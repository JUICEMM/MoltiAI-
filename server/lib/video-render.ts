// Authenticated proxies so the browser never talks to the Render worker directly (V2-M0 segment 6).
//   POST /api/video/render         → worker POST /render (metered as render-worker, audited)
//   GET  /api/video/media/:file    → worker GET /out/:file (streams the MP4, forwards Range)
// Both routes sit behind the /api/** auth middleware (session cookie or machine Bearer); the worker secret
// is attached server-side by workerFetch().

import type { Principal } from './auth/authorize';
import { errorResponse, jsonResponse } from './http';
import { METER_SPECS, meterBefore, type LegacyRequest } from './metering';
import { isWorkerOutputFile, readWorkerClientConfig, toMediaPath, workerFetch, type Env } from './video-worker';

/** Vercel Functions reject request bodies over 4.5 MB; stay below it. Larger uploads move to Blob in M5. */
export const MAX_RENDER_UPLOAD_BYTES = 4 * 1024 * 1024;
const RENDER_TIMEOUT_MS = 280_000;
const MEDIA_TIMEOUT_MS = 60_000;

export interface ProxyDeps {
  fetchImpl?: typeof fetch;
  meter?: typeof meterBefore;
}

class TooLarge extends Error {}

async function readLimited(request: Request, max: number): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new TooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

const notConfigured = (missing: string[]): Response =>
  errorResponse(503, 'worker_not_configured', `影片渲染服務未設定（${missing.join(', ')}）。`);

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Maps a worker error to what the browser may see. Worker auth/config problems are never exposed in detail. */
function mapWorkerError(status: number, body: unknown): { status: number; code: string; message: string } {
  const err = record(record(body).error);
  const code = typeof err.code === 'string' && /^[a-z][a-z0-9_]{0,39}$/.test(err.code) ? err.code : null;
  if (status === 400) return { status: 400, code: code ?? 'invalid_request', message: typeof body === 'string' ? body.slice(0, 200) : '請求內容不正確。' };
  if (status === 413) return { status: 413, code: code ?? 'payload_too_large', message: '上傳檔案過大。' };
  if (status === 422) return { status: 422, code: code ?? 'unsupported_media', message: '檔案格式不支援（請用 JPEG、PNG、WebP）。' };
  if (status === 401 || status === 403 || status === 503) return { status: 502, code: 'worker_auth_failed', message: '影片渲染服務授權失敗，請通知管理員。' };
  return { status: 502, code: 'worker_failed', message: '影片渲染失敗。' };
}

export async function handleVideoRender(
  request: Request,
  principal: Principal | null | undefined,
  env: Env,
  deps: ProxyDeps = {},
): Promise<Response> {
  if (request.method !== 'POST') return errorResponse(405, 'method_not_allowed', 'POST only.');
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    return errorResponse(415, 'unsupported_content_type', 'Expected multipart/form-data.');
  }
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RENDER_UPLOAD_BYTES) {
    return errorResponse(413, 'payload_too_large', '上傳總大小超過 4 MB，請壓縮圖片後再試。');
  }
  const cfg = readWorkerClientConfig(env);
  if (!cfg.ok) return notConfigured(cfg.missing);

  let body: Uint8Array;
  try {
    body = await readLimited(request, MAX_RENDER_UPLOAD_BYTES);
  } catch (error) {
    if (error instanceof TooLarge) return errorResponse(413, 'payload_too_large', '上傳總大小超過 4 MB，請壓縮圖片後再試。');
    return errorResponse(400, 'invalid_request', 'Could not read the request body.');
  }

  const legacyReq: LegacyRequest = { method: 'POST', headers: {}, url: new URL(request.url).pathname };
  const gate = await (deps.meter ?? meterBefore)(METER_SPECS.videoRender, legacyReq, principal, env);
  if (gate && !gate.ok) return jsonResponse(gate.status, gate.body);

  const finish = async (response: Response): Promise<Response> => {
    if (gate) {
      const parsed: unknown = await response.clone().json().catch(() => null);
      await gate.finish(response.status, parsed);
    }
    if (gate?.warnings.length) response.headers.set('x-budget-warning', gate.warnings.join(','));
    return response;
  };

  let workerResponse: Response;
  try {
    workerResponse = await workerFetch(
      '/render',
      { method: 'POST', body: body as BodyInit, headers: { 'content-type': contentType }, signal: AbortSignal.timeout(RENDER_TIMEOUT_MS) },
      { env, fetchImpl: deps.fetchImpl },
    );
  } catch {
    return finish(errorResponse(502, 'worker_unreachable', '無法連線到影片渲染服務。'));
  }

  const text = await workerResponse.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch {}

  if (!workerResponse.ok) {
    const mapped = mapWorkerError(workerResponse.status, parsed);
    return finish(errorResponse(mapped.status, mapped.code, mapped.message));
  }
  const data = record(parsed);
  const mediaPath = toMediaPath(data.videoUrl);
  if (!mediaPath) return finish(errorResponse(502, 'worker_invalid_response', '影片渲染服務回應格式不正確。'));
  return finish(jsonResponse(200, {
    ok: true,
    jobId: typeof data.jobId === 'string' ? data.jobId : null,
    status: 'ready',
    videoUrl: mediaPath,
  }));
}

const RANGE = /^bytes=\d*-\d*$/;
const PASS_HEADERS = ['content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

export async function handleVideoMedia(file: string, request: Request, env: Env, deps: ProxyDeps = {}): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return errorResponse(405, 'method_not_allowed', 'GET only.');
  if (!isWorkerOutputFile(file)) return errorResponse(404, 'not_found', 'Not found.');
  const cfg = readWorkerClientConfig(env);
  if (!cfg.ok) return notConfigured(cfg.missing);

  const headers: Record<string, string> = {};
  const range = request.headers.get('range');
  if (range && RANGE.test(range)) headers.range = range;

  let upstream: Response;
  try {
    upstream = await workerFetch(`/out/${file}`, { method: request.method, headers, signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS) }, { env, fetchImpl: deps.fetchImpl });
  } catch {
    return errorResponse(502, 'worker_unreachable', '無法連線到影片渲染服務。');
  }
  if (upstream.status === 404) return errorResponse(404, 'not_found', 'Not found.');
  if (upstream.status !== 200 && upstream.status !== 206) {
    await upstream.body?.cancel().catch(() => {});
    const mapped = mapWorkerError(upstream.status, null);
    return errorResponse(mapped.status, mapped.code, mapped.message);
  }
  const out = new Headers({
    'content-type': 'video/mp4',
    'cache-control': 'private, no-store',
    'content-disposition': `inline; filename="${file}"`,
    'x-content-type-options': 'nosniff',
  });
  for (const name of PASS_HEADERS) {
    const v = upstream.headers.get(name);
    if (v) out.set(name, v);
  }
  return new Response(request.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers: out });
}
