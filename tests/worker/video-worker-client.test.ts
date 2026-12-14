import { describe, expect, it, vi } from 'vitest';
import { authorizeApiRequest } from '../../server/lib/auth/authorize';
import type { MeterGate } from '../../server/lib/metering';
import { handleVideoMedia, handleVideoRender, MAX_RENDER_UPLOAD_BYTES } from '../../server/lib/video-render';
import {
  readWorkerClientConfig,
  toMediaPath,
  workerFetch,
  WorkerNotConfiguredError,
  workerOutputPath,
} from '../../server/lib/video-worker';

// All worker traffic is a mocked fetch; nothing here opens a network connection.

const SECRET = 's'.repeat(48);
const ENV = { WORKER_SHARED_SECRET: SECRET, VIDEO_WORKER_URL: 'https://worker.example.test/' };
const SITE = 'https://site.example.test';
const USER = { kind: 'user' as const, email: 'owner@example.com', issuedAt: 0, expiresAt: 0 };

type FetchArgs = [input: string | URL | Request, init?: RequestInit];
const mockFetch = (response: () => Response) => vi.fn<(...args: FetchArgs) => Promise<Response>>(async () => response());
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const headerOf = (init: RequestInit | undefined, name: string) => new Headers(init?.headers).get(name);

/** A meter stub that always allows and records the audit outcome. */
function allowMeter() {
  const finish = vi.fn(async () => {});
  const meter = vi.fn(async (_spec: { route: string }, ..._rest: unknown[]): Promise<MeterGate> => ({ ok: true, warnings: [], finish }));
  return { meter, finish };
}

const multipart = (bytes = 10, extraHeaders: Record<string, string> = {}) =>
  new Request(`${SITE}/api/video/render`, {
    method: 'POST',
    headers: { 'content-type': 'multipart/form-data; boundary=x', ...extraHeaders },
    body: new Uint8Array(bytes),
  });

describe('readWorkerClientConfig', () => {
  it('requires WORKER_SHARED_SECRET (>= 32 chars) and reports names only', () => {
    expect(readWorkerClientConfig({})).toEqual({ ok: false, missing: ['WORKER_SHARED_SECRET'] });
    expect(readWorkerClientConfig({ WORKER_SHARED_SECRET: 'short' })).toEqual({ ok: false, missing: ['WORKER_SHARED_SECRET'] });
    // The website machine token is a separate credential and is not used for the worker.
    expect(readWorkerClientConfig({ V2_MACHINE_TOKEN: SECRET }).ok).toBe(false);
    expect(readWorkerClientConfig(ENV)).toEqual({ ok: true, config: { baseUrl: 'https://worker.example.test', secret: SECRET } });
  });

  it('rejects non-https worker URLs (except localhost) and URLs with credentials', () => {
    expect(readWorkerClientConfig({ ...ENV, VIDEO_WORKER_URL: 'http://worker.example.test' })).toMatchObject({ ok: false, missing: ['VIDEO_WORKER_URL'] });
    expect(readWorkerClientConfig({ ...ENV, VIDEO_WORKER_URL: 'https://u:p@worker.example.test' }).ok).toBe(false);
    expect(readWorkerClientConfig({ ...ENV, VIDEO_WORKER_URL: 'http://127.0.0.1:8787' }).ok).toBe(true);
  });
});

describe('workerFetch', () => {
  it('sends nothing when the secret is missing (fail closed)', async () => {
    const fetchImpl = mockFetch(() => json(200, {}));
    await expect(workerFetch('/render', {}, { env: {}, fetchImpl })).rejects.toBeInstanceOf(WorkerNotConfiguredError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('attaches the Bearer secret, strips cookies and refuses redirects', async () => {
    const fetchImpl = mockFetch(() => json(200, { ok: true }));
    await workerFetch('/analyze', { method: 'POST', headers: { cookie: 'a=b', authorization: 'Bearer other' } }, { env: ENV, fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://worker.example.test/analyze');
    expect(headerOf(init, 'authorization')).toBe(`Bearer ${SECRET}`);
    expect(headerOf(init, 'cookie')).toBeNull();
    expect(init?.redirect).toBe('error');
  });

  it('rejects relative or protocol-relative paths', async () => {
    const fetchImpl = mockFetch(() => json(200, {}));
    await expect(workerFetch('render', {}, { env: ENV, fetchImpl })).rejects.toThrow();
    await expect(workerFetch('//evil.example/x', {}, { env: ENV, fetchImpl })).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('never puts the secret in error messages', async () => {
    const error = await workerFetch('/x', {}, { env: { WORKER_SHARED_SECRET: 'short-secret-value' } }).catch((e: unknown) => e);
    expect(String((error as Error).message)).toContain('WORKER_SHARED_SECRET');
    expect(String((error as Error).message)).not.toContain('short-secret-value');
  });
});

describe('worker output paths', () => {
  it('maps worker URLs to the authenticated media route and rejects anything else', () => {
    expect(toMediaPath('https://worker.example.test/out/2026-12-11T00-00-00-000Z.mp4')).toBe('/api/video/media/2026-12-11T00-00-00-000Z.mp4');
    expect(workerOutputPath('https://worker.example.test/out/a.mp4')).toBe('/out/a.mp4');
    for (const bad of ['https://w/out/../etc/passwd', 'https://w/out/a.exe', 'https://w/other/a.mp4', 'https://w/out/.hidden.mp4', 42, null]) {
      expect(toMediaPath(bad)).toBeNull();
    }
  });
});

describe('POST /api/video/render (proxy)', () => {
  it('is not public: no session and no Bearer → 401 from the API auth middleware', () => {
    const decision = authorizeApiRequest(new Request(`${SITE}/api/video/render`, { method: 'POST' }), {});
    expect(decision.ok ? 200 : decision.response.status).toBe(401);
    const media = authorizeApiRequest(new Request(`${SITE}/api/video/media/a.mp4`), {});
    expect(media.ok ? 200 : media.response.status).toBe(401);
  });

  it('validates method, content type and size before touching the worker', async () => {
    const fetchImpl = mockFetch(() => json(200, {}));
    const { meter } = allowMeter();
    const deps = { fetchImpl, meter };
    expect((await handleVideoRender(new Request(`${SITE}/api/video/render`), USER, ENV, deps)).status).toBe(405);
    const jsonReq = new Request(`${SITE}/api/video/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect((await handleVideoRender(jsonReq, USER, ENV, deps)).status).toBe(415);
    const declared = multipart(10, { 'content-length': String(MAX_RENDER_UPLOAD_BYTES + 1) });
    expect((await handleVideoRender(declared, USER, ENV, deps)).status).toBe(413);
    expect((await handleVideoRender(multipart(MAX_RENDER_UPLOAD_BYTES + 1), USER, ENV, deps)).status).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(meter).not.toHaveBeenCalled();
  });

  it('returns 503 with variable names when the worker secret is not set, without calling the worker', async () => {
    const fetchImpl = mockFetch(() => json(200, {}));
    const res = await handleVideoRender(multipart(), USER, {}, { fetchImpl, meter: allowMeter().meter });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: 'worker_not_configured' } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('stops when the budget guard denies', async () => {
    const fetchImpl = mockFetch(() => json(200, {}));
    const meter = vi.fn(async (): Promise<MeterGate> => ({ ok: false, status: 429, body: { ok: false, error: { code: 'budget_exceeded', message: 'x' } } }));
    const res = await handleVideoRender(multipart(), USER, ENV, { fetchImpl, meter });
    expect(res.status).toBe(429);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('forwards the upload with the secret and rewrites videoUrl to the media route', async () => {
    const fetchImpl = mockFetch(() => json(200, { jobId: 'j1', status: 'ready', videoUrl: 'https://worker.example.test/out/j1.mp4' }));
    const { meter, finish } = allowMeter();
    const res = await handleVideoRender(multipart(128), USER, ENV, { fetchImpl, meter });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, jobId: 'j1', status: 'ready', videoUrl: '/api/video/media/j1.mp4' });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://worker.example.test/render');
    expect(headerOf(init, 'authorization')).toBe(`Bearer ${SECRET}`);
    expect(headerOf(init, 'content-type')).toBe('multipart/form-data; boundary=x');
    expect((init?.body as Uint8Array).byteLength).toBe(128);
    expect(meter.mock.calls[0]?.[0]).toMatchObject({ route: 'POST /api/video/render' });
    expect(finish).toHaveBeenCalledWith(200, expect.objectContaining({ ok: true }));
  });

  it('hides worker auth failures and passes through validation errors', async () => {
    const authFail = await handleVideoRender(multipart(), USER, ENV, { fetchImpl: mockFetch(() => json(401, { ok: false, error: { code: 'unauthorized', message: 'Authentication required.' } })), meter: allowMeter().meter });
    expect(authFail.status).toBe(502);
    expect(await authFail.json()).toMatchObject({ error: { code: 'worker_auth_failed' } });
    const badType = await handleVideoRender(multipart(), USER, ENV, { fetchImpl: mockFetch(() => json(422, { ok: false, error: { code: 'unsupported_media', message: 'x' } })), meter: allowMeter().meter });
    expect(badType.status).toBe(422);
    const down = await handleVideoRender(multipart(), USER, ENV, { fetchImpl: vi.fn(async () => { throw new TypeError('fetch failed'); }), meter: allowMeter().meter });
    expect(down.status).toBe(502);
    const weird = await handleVideoRender(multipart(), USER, ENV, { fetchImpl: mockFetch(() => json(200, { videoUrl: 'https://evil.example/x.mp4?a' })), meter: allowMeter().meter });
    // A videoUrl that is not a worker /out/*.mp4 path is never handed to the browser.
    expect(weird.status).toBe(502);
  });
});

describe('GET /api/video/media/:file (proxy)', () => {
  const get = (headers: Record<string, string> = {}) => new Request(`${SITE}/api/video/media/j1.mp4`, { headers });

  it('rejects unsafe file names without calling the worker', async () => {
    const fetchImpl = mockFetch(() => new Response('x'));
    for (const name of ['..%2Fsecret.mp4', 'a.exe', '.hidden.mp4', '']) {
      expect((await handleVideoMedia(name, get(), ENV, { fetchImpl })).status).toBe(404);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('streams the MP4 with Range support and the secret attached', async () => {
    const fetchImpl = mockFetch(() => new Response('abc', { status: 206, headers: { 'content-range': 'bytes 0-2/100', 'content-length': '3', 'set-cookie': 'x=y' } }));
    const res = await handleVideoMedia('j1.mp4', get({ range: 'bytes=0-2' }), ENV, { fetchImpl });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(res.headers.get('content-range')).toBe('bytes 0-2/100');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await res.text()).toBe('abc');
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://worker.example.test/out/j1.mp4');
    expect(headerOf(init, 'authorization')).toBe(`Bearer ${SECRET}`);
    expect(headerOf(init, 'range')).toBe('bytes=0-2');
  });

  it('drops malformed Range headers and maps worker errors', async () => {
    const fetchImpl = mockFetch(() => new Response('', { status: 401 }));
    const res = await handleVideoMedia('j1.mp4', get({ range: 'bytes=0-2, 5-9' }), ENV, { fetchImpl });
    expect(res.status).toBe(502);
    expect(headerOf(fetchImpl.mock.calls[0]?.[1], 'range')).toBeNull();
    expect((await handleVideoMedia('j1.mp4', get(), ENV, { fetchImpl: mockFetch(() => new Response('', { status: 404 })) })).status).toBe(404);
    expect((await handleVideoMedia('j1.mp4', get(), {}, { fetchImpl })).status).toBe(503);
  });
});
