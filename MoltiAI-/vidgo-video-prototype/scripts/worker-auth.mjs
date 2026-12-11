// Render worker authentication, CORS and upload limits (V2-M0 segment 6).
// Node built-ins only (no new dependency). Pure functions so they can be unit tested without a server.
//
// Rules:
// - Every endpoint requires `Authorization: Bearer <WORKER_SHARED_SECRET>` (constant-time comparison).
//   Only the website backend holds the secret; browsers never call the worker directly.
// - WORKER_SHARED_SECRET missing or shorter than 32 characters → every request gets 503 (fail closed).
// - The secret is read by variable name only and is never logged or echoed.
// - CORS: exact-match allowlist from ALLOWED_ORIGIN (comma separated). Never `*`, never reflects an unknown Origin.
// - Request bodies are bounded (Content-Length check plus streaming limits in the multipart/JSON readers).

import {createHash, timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

export const SECRET_ENV = 'WORKER_SHARED_SECRET';
export const MIN_SECRET_LENGTH = 32;

const DEFAULTS = {
  maxFileBytes: 20 * 1024 * 1024,
  maxBodyBytes: 110 * 1024 * 1024,
  maxJsonBytes: 64 * 1024,
  maxFiles: 9, // 8 media + 1 music
};

const positiveInt = (raw, fallback, max) => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= max ? n : fallback;
};

function parseOrigins(raw) {
  if (!raw) return [];
  const origins = [];
  for (const item of String(raw).split(',')) {
    const value = item.trim();
    if (!value || value === '*') continue; // `*` is never honoured.
    try {
      const url = new URL(value);
      const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
      if (url.protocol === 'https:' || (local && url.protocol === 'http:')) origins.push(url.origin);
    } catch {}
  }
  return [...new Set(origins)];
}

/** Reads configuration from environment variable names. Never returns or logs the secret elsewhere. */
export function readWorkerConfig(env = process.env) {
  const raw = typeof env[SECRET_ENV] === 'string' ? env[SECRET_ENV].trim() : '';
  return {
    secret: raw.length >= MIN_SECRET_LENGTH ? raw : null,
    allowedOrigins: parseOrigins(env.ALLOWED_ORIGIN),
    publicHealth: env.WORKER_PUBLIC_HEALTH === '1',
    maxFileBytes: positiveInt(env.WORKER_MAX_FILE_BYTES, DEFAULTS.maxFileBytes, 200 * 1024 * 1024),
    maxBodyBytes: positiveInt(env.WORKER_MAX_BODY_BYTES, DEFAULTS.maxBodyBytes, 1024 * 1024 * 1024),
    maxJsonBytes: DEFAULTS.maxJsonBytes,
    maxFiles: DEFAULTS.maxFiles,
  };
}

/** Constant-time comparison: both sides are hashed first so length never leaks through an early exit. */
export function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a), 'utf8').digest();
  const hb = createHash('sha256').update(String(b), 'utf8').digest();
  return timingSafeEqual(ha, hb) && String(a).length === String(b).length;
}

export function bearerToken(header) {
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : null;
}

const headerValue = (headers, name) => {
  const v = headers?.[name];
  return Array.isArray(v) ? v[0] : v;
};

/** CORS headers for a request: only an exact allowlisted Origin is echoed; otherwise no ACAO at all. */
export function corsHeaders(origin, config) {
  const headers = {Vary: 'Origin'};
  if (origin && config.allowedOrigins.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET,POST,OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    headers['Access-Control-Max-Age'] = '600';
  }
  return headers;
}

const deny = (status, code, message) => ({ok: false, status, body: {ok: false, error: {code, message}}});

/**
 * Decides whether a request may proceed. Returns `{ok:true}` or `{ok:false,status,body}`.
 * `request` = {method, pathname, headers} (headers as lower-case Node IncomingHttpHeaders).
 */
export function authorizeWorkerRequest(request, config) {
  const method = String(request.method || 'GET').toUpperCase();
  const origin = headerValue(request.headers, 'origin');

  // CORS preflight carries no credentials. Answer only allowlisted origins; never grants access by itself.
  if (method === 'OPTIONS') {
    return origin && config.allowedOrigins.includes(origin)
      ? {ok: true, preflight: true}
      : deny(403, 'origin_not_allowed', 'Origin not allowed.');
  }

  if (!config.secret) {
    return deny(503, 'worker_auth_not_configured', `Worker authentication is not configured (${SECRET_ENV}).`);
  }

  // A browser request from a non-allowlisted Origin is rejected even if it somehow carries a token.
  if (origin && !config.allowedOrigins.includes(origin)) return deny(403, 'origin_not_allowed', 'Origin not allowed.');

  if (method === 'GET' && request.pathname === '/health' && config.publicHealth) return {ok: true, publicHealth: true};

  const token = bearerToken(headerValue(request.headers, 'authorization'));
  if (!token || !safeEqual(token, config.secret)) return deny(401, 'unauthorized', 'Authentication required.');

  const length = Number(headerValue(request.headers, 'content-length'));
  if (Number.isFinite(length) && length > config.maxBodyBytes) {
    return deny(413, 'payload_too_large', 'Request body is too large.');
  }
  return {ok: true};
}

/** Writes a JSON denial. Never echoes request headers or configuration values. */
export function sendDenied(req, res, decision, config) {
  res.writeHead(decision.status, {
    ...corsHeaders(headerValue(req.headers, 'origin'), config),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(decision.status === 401 ? {'WWW-Authenticate': 'Bearer'} : {}),
  });
  res.end(JSON.stringify(decision.body));
}

// ---------------------------------------------------------------------------------------------
// Upload type checks: the extension must be allowed AND the file content must match (magic bytes).
// SVG is not accepted (scriptable). A renamed executable is rejected.

export const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);
export const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm']);
export const AUDIO_EXT = new Set(['.mp3', '.m4a', '.aac', '.wav']);

const startsWith = (buf, bytes, offset = 0) => bytes.every((b, i) => buf[offset + i] === b);
const ascii = (buf, start, end) => buf.subarray(start, end).toString('latin1');

/** Detects a coarse media kind from the first bytes: 'jpeg'|'png'|'webp'|'isobmff'|'webm'|'mp3'|'wav'|'aac'|null. */
export function sniffMedia(buf) {
  if (!buf || buf.length < 4) return null;
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (buf.length >= 12 && ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return 'webp';
  if (buf.length >= 12 && ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WAVE') return 'wav';
  if (buf.length >= 8 && ascii(buf, 4, 8) === 'ftyp') return 'isobmff'; // mp4 / mov / m4v / m4a
  if (startsWith(buf, [0x1a, 0x45, 0xdf, 0xa3])) return 'webm';
  if (ascii(buf, 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && (buf[1] & 0x06) !== 0)) return 'mp3';
  if (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) return 'aac'; // ADTS
  return null;
}

const KINDS_BY_EXT = {
  '.jpg': ['jpeg'], '.jpeg': ['jpeg'], '.png': ['png'], '.webp': ['webp'],
  '.mp4': ['isobmff'], '.mov': ['isobmff'], '.m4v': ['isobmff'], '.webm': ['webm'],
  '.mp3': ['mp3'], '.m4a': ['isobmff'], '.aac': ['aac'], '.wav': ['wav'],
};

/** field: 'images' | 'media' | 'music'. Returns true when the extension is allowed for the field and the bytes match. */
export function isAllowedUpload(field, filename, head) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  const allowed =
    field === 'images' ? IMAGE_EXT.has(ext)
      : field === 'media' ? IMAGE_EXT.has(ext) || VIDEO_EXT.has(ext)
        : field === 'music' ? AUDIO_EXT.has(ext)
          : false;
  if (!allowed) return false;
  const kind = sniffMedia(head);
  return kind !== null && KINDS_BY_EXT[ext].includes(kind);
}

/** Validates saved files by reading their first bytes. Returns the list of offending paths. */
export async function findInvalidUploads(entries) {
  const invalid = [];
  for (const {field, filePath} of entries) {
    let head = Buffer.alloc(0);
    try { head = (await readFile(filePath)).subarray(0, 16); } catch {}
    if (!isAllowedUpload(field, filePath, head)) invalid.push(filePath);
  }
  return invalid;
}

/** Busboy limits derived from config. */
export const busboyLimits = (config) => ({
  fileSize: config.maxFileBytes,
  files: config.maxFiles,
  fields: 20,
  fieldSize: 64 * 1024,
  parts: config.maxFiles + 20,
});

/** Error carrying an HTTP status so the server's catch can answer 413/422 instead of 500. */
export class WorkerHttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Generic message for unexpected errors so internal paths are not leaked to callers. */
export function errorResponse(error) {
  if (error instanceof WorkerHttpError) return {status: error.status, body: {ok: false, error: {code: error.code, message: error.message}}};
  return {status: 500, body: {ok: false, error: {code: 'internal_error', message: 'Internal error'}}};
}
