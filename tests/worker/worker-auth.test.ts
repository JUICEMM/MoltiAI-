import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  authorizeWorkerRequest,
  bearerToken,
  corsHeaders,
  errorResponse,
  findInvalidUploads,
  isAllowedUpload,
  readWorkerConfig,
  safeEqual,
  sendDenied,
  sniffMedia,
  WorkerHttpError,
} from '../../MoltiAI-/vidgo-video-prototype/scripts/worker-auth.mjs';

// Unit tests only: no worker process is started and no network connection is made.

const SECRET = 'w'.repeat(48);
const SITE = 'https://molti-ai-drab.vercel.app';
const config = readWorkerConfig({ WORKER_SHARED_SECRET: SECRET, ALLOWED_ORIGIN: `${SITE}, *, http://evil.example, not a url` });
const req = (method: string, pathname: string, headers: Record<string, string> = {}) => ({ method, pathname, headers });
const auth = { authorization: `Bearer ${SECRET}` };

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const MP4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
const EXE = Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

describe('worker config', () => {
  it('reads the secret by name and treats short or missing secrets as not configured', () => {
    expect(readWorkerConfig({}).secret).toBeNull();
    expect(readWorkerConfig({ WORKER_SHARED_SECRET: 'short' }).secret).toBeNull();
    expect(readWorkerConfig({ WORKER_SHARED_SECRET: ` ${SECRET} ` }).secret).toBe(SECRET);
    // A different variable name (e.g. the website's V2_MACHINE_TOKEN) is not accepted as the worker secret.
    expect(readWorkerConfig({ V2_MACHINE_TOKEN: SECRET }).secret).toBeNull();
  });

  it('never allows * and keeps only valid https (or localhost) origins', () => {
    expect(config.allowedOrigins).toEqual([SITE]);
    expect(readWorkerConfig({ ALLOWED_ORIGIN: '*' }).allowedOrigins).toEqual([]);
    expect(readWorkerConfig({ ALLOWED_ORIGIN: 'http://localhost:5173' }).allowedOrigins).toEqual(['http://localhost:5173']);
  });

  it('bounds size limits', () => {
    expect(readWorkerConfig({ WORKER_MAX_FILE_BYTES: '-1' }).maxFileBytes).toBe(20 * 1024 * 1024);
    expect(readWorkerConfig({ WORKER_MAX_FILE_BYTES: '1024' }).maxFileBytes).toBe(1024);
  });
});

describe('bearer check', () => {
  it('parses Bearer headers strictly', () => {
    expect(bearerToken(`Bearer ${SECRET}`)).toBe(SECRET);
    expect(bearerToken(`bearer ${SECRET}`)).toBe(SECRET);
    expect(bearerToken(SECRET)).toBeNull();
    expect(bearerToken(`Basic ${SECRET}`)).toBeNull();
    expect(bearerToken(undefined)).toBeNull();
  });

  it('compares in constant time and rejects prefixes', () => {
    expect(safeEqual(SECRET, SECRET)).toBe(true);
    expect(safeEqual(SECRET, SECRET.slice(0, -1))).toBe(false);
    expect(safeEqual(SECRET, `${SECRET}x`)).toBe(false);
  });
});

describe('authorizeWorkerRequest', () => {
  const endpoints: [string, string][] = [
    ['POST', '/render'],
    ['GET', '/out/2026-12-11T00-00-00-000Z.mp4'],
    ['GET', '/health'],
    ['POST', '/analyze'],
    ['POST', '/api/diagnose'],
    ['GET', '/jobs/abc'],
  ];

  it.each(endpoints)('%s %s without a token → 401', (method, pathname) => {
    expect(authorizeWorkerRequest(req(method, pathname), config)).toMatchObject({ ok: false, status: 401 });
  });

  it.each(endpoints)('%s %s with a wrong token → 401', (method, pathname) => {
    const wrong = { authorization: `Bearer ${'x'.repeat(48)}` };
    expect(authorizeWorkerRequest(req(method, pathname, wrong), config)).toMatchObject({ ok: false, status: 401 });
  });

  it.each(endpoints)('%s %s with the shared secret → allowed', (method, pathname) => {
    expect(authorizeWorkerRequest(req(method, pathname, auth), config)).toEqual({ ok: true });
  });

  it('fails closed (503) for every request when the secret is not configured', () => {
    const none = readWorkerConfig({ ALLOWED_ORIGIN: SITE });
    const decision = authorizeWorkerRequest(req('POST', '/render', auth), none);
    expect(decision).toMatchObject({ ok: false, status: 503 });
    expect(JSON.stringify(decision)).toContain('WORKER_SHARED_SECRET');
    expect(authorizeWorkerRequest(req('GET', '/health'), none)).toMatchObject({ ok: false, status: 503 });
  });

  it('does not accept the token in a query string or cookie', () => {
    expect(authorizeWorkerRequest(req('GET', `/out/a.mp4?token=${SECRET}`), config)).toMatchObject({ status: 401 });
    expect(authorizeWorkerRequest(req('GET', '/out/a.mp4', { cookie: `token=${SECRET}` }), config)).toMatchObject({ status: 401 });
  });

  it('rejects browser requests from origins outside the allowlist, even with a token', () => {
    const decision = authorizeWorkerRequest(req('POST', '/render', { ...auth, origin: 'https://evil.example' }), config);
    expect(decision).toMatchObject({ ok: false, status: 403 });
  });

  it('answers CORS preflight only for allowlisted origins and never grants access by itself', () => {
    expect(authorizeWorkerRequest(req('OPTIONS', '/render', { origin: SITE }), config)).toEqual({ ok: true, preflight: true });
    expect(authorizeWorkerRequest(req('OPTIONS', '/render', { origin: 'https://evil.example' }), config)).toMatchObject({ status: 403 });
    expect(authorizeWorkerRequest(req('OPTIONS', '/render'), config)).toMatchObject({ status: 403 });
  });

  it('rejects oversized bodies by Content-Length before reading them', () => {
    const big = String(config.maxBodyBytes + 1);
    expect(authorizeWorkerRequest(req('POST', '/render', { ...auth, 'content-length': big }), config)).toMatchObject({ status: 413 });
    // Size is only checked after authentication, so an anonymous caller still gets 401.
    expect(authorizeWorkerRequest(req('POST', '/render', { 'content-length': big }), config)).toMatchObject({ status: 401 });
  });

  it('can expose a minimal health check only when explicitly enabled', () => {
    const open = readWorkerConfig({ WORKER_SHARED_SECRET: SECRET, WORKER_PUBLIC_HEALTH: '1' });
    expect(authorizeWorkerRequest(req('GET', '/health'), open)).toEqual({ ok: true, publicHealth: true });
    expect(authorizeWorkerRequest(req('GET', '/out/a.mp4'), open)).toMatchObject({ status: 401 });
  });
});

describe('CORS headers', () => {
  it('echoes only an allowlisted origin and never *', () => {
    expect(corsHeaders(SITE, config)['Access-Control-Allow-Origin']).toBe(SITE);
    expect(corsHeaders('https://evil.example', config)['Access-Control-Allow-Origin']).toBeUndefined();
    expect(corsHeaders(undefined, config)['Access-Control-Allow-Origin']).toBeUndefined();
    expect(corsHeaders(SITE, config)['Access-Control-Allow-Headers']).toContain('Authorization');
  });
});

describe('sendDenied', () => {
  it('writes JSON without echoing the token and logs nothing', () => {
    const log = vi.spyOn(console, 'log');
    const warn = vi.spyOn(console, 'warn');
    const error = vi.spyOn(console, 'error');
    const written: { status?: number; headers?: Record<string, string>; body?: string } = {};
    const res = {
      writeHead(status: number, headers: Record<string, string>) { written.status = status; written.headers = headers; return this; },
      end(body: string) { written.body = body; return this; },
    };
    const wrong = `Bearer ${'y'.repeat(48)}`;
    const request = { headers: { authorization: wrong, origin: 'https://evil.example' } };
    const decision = authorizeWorkerRequest(req('POST', '/render', { authorization: wrong }), config);
    if (decision.ok) throw new Error('expected denial');
    sendDenied(request as never, res as never, decision, config);
    expect(written.status).toBe(401);
    expect(written.headers?.['WWW-Authenticate']).toBe('Bearer');
    expect(written.headers?.['Access-Control-Allow-Origin']).toBeUndefined();
    expect(written.body).not.toContain('y'.repeat(48));
    expect(written.body).not.toContain(SECRET);
    expect(JSON.parse(written.body ?? '{}')).toEqual({ ok: false, error: { code: 'unauthorized', message: 'Authentication required.' } });
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});

describe('upload type checks', () => {
  it('detects media by magic bytes', () => {
    expect(sniffMedia(PNG)).toBe('png');
    expect(sniffMedia(JPEG)).toBe('jpeg');
    expect(sniffMedia(MP4)).toBe('isobmff');
    expect(sniffMedia(EXE)).toBeNull();
    expect(sniffMedia(SVG)).toBeNull();
  });

  it('accepts matching extension + content and rejects SVG, renamed executables and wrong fields', () => {
    expect(isAllowedUpload('images', 'a.png', PNG)).toBe(true);
    expect(isAllowedUpload('images', 'a.JPG', JPEG)).toBe(true);
    expect(isAllowedUpload('media', 'clip.mp4', MP4)).toBe(true);
    expect(isAllowedUpload('images', 'clip.mp4', MP4)).toBe(false);
    expect(isAllowedUpload('images', 'a.svg', SVG)).toBe(false);
    expect(isAllowedUpload('images', 'photo.jpg', EXE)).toBe(false);
    expect(isAllowedUpload('images', 'photo.jpg', PNG)).toBe(false);
    expect(isAllowedUpload('music', 'song.exe', EXE)).toBe(false);
    expect(isAllowedUpload('other', 'a.png', PNG)).toBe(false);
  });

  const dirs: string[] = [];
  afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }); });

  it('finds invalid files on disk', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'worker-auth-'));
    dirs.push(dir);
    const good = path.join(dir, 'images-1-a.png');
    const bad = path.join(dir, 'images-2-b.jpg');
    await writeFile(good, PNG);
    await writeFile(bad, EXE);
    expect(await findInvalidUploads([{ field: 'images', filePath: good }, { field: 'images', filePath: bad }])).toEqual([bad]);
  });
});

describe('error responses', () => {
  it('maps known errors and hides internal messages', () => {
    expect(errorResponse(new WorkerHttpError(413, 'file_too_large', 'too big'))).toMatchObject({ status: 413 });
    const hidden = errorResponse(new Error('ENOENT C:\\secret\\path'));
    expect(hidden.status).toBe(500);
    expect(JSON.stringify(hidden)).not.toContain('secret');
  });
});

describe('worker server files', () => {
  // Syntax check only (`node --check` parses without executing); no server is started.
  it.each(['worker-server.mjs', 'worker-server-v2.mjs'])('%s parses', (file) => {
    const full = path.join(process.cwd(), 'MoltiAI-', 'vidgo-video-prototype', 'scripts', file);
    expect(() => execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' })).not.toThrow();
  });
});
