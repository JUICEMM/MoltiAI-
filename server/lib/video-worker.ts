// Server-side client for the Render video worker (V2-M0 segment 6).
// Every call carries `Authorization: Bearer <WORKER_SHARED_SECRET>`. The secret is read by variable name only,
// is never logged, and never reaches the browser. Without it no request is sent at all (fail closed).

export type Env = Readonly<Record<string, string | undefined>>;

export const WORKER_SECRET_ENV = 'WORKER_SHARED_SECRET';
export const DEFAULT_WORKER_URL = 'https://molti-ai-worker.onrender.com';
const MIN_SECRET_LENGTH = 32;

export interface WorkerClientConfig {
  baseUrl: string;
  secret: string;
}

export type WorkerClientConfigResult =
  | { ok: true; config: WorkerClientConfig }
  | { ok: false; missing: string[] };

function validBaseUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
    if (url.username || url.password) return null;
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * Worker URL: VIDEO_WORKER_URL (server-only). VITE_VIDEO_WORKER_URL is still read as a fallback for existing
 * deployments; it carries no secret. Missing both → the existing Render service URL.
 */
export function readWorkerClientConfig(env: Env): WorkerClientConfigResult {
  const missing: string[] = [];
  const rawUrl = env.VIDEO_WORKER_URL?.trim() || env.VITE_VIDEO_WORKER_URL?.trim() || DEFAULT_WORKER_URL;
  const baseUrl = validBaseUrl(rawUrl);
  if (!baseUrl) missing.push('VIDEO_WORKER_URL');
  const secret = env[WORKER_SECRET_ENV]?.trim() ?? '';
  if (secret.length < MIN_SECRET_LENGTH) missing.push(WORKER_SECRET_ENV);
  return baseUrl && missing.length === 0 ? { ok: true, config: { baseUrl, secret } } : { ok: false, missing };
}

export class WorkerNotConfiguredError extends Error {
  readonly missing: string[];
  constructor(missing: string[]) {
    // Names only, never values.
    super(`Video worker is not configured (${missing.join(', ')}).`);
    this.name = 'WorkerNotConfiguredError';
    this.missing = missing;
  }
}

/**
 * fetch() against the worker with the shared secret attached. `path` must be an absolute worker path
 * (e.g. `/render`). Redirects are refused so the Authorization header can never follow one off-host.
 */
export async function workerFetch(
  path: string,
  init: RequestInit = {},
  options: { env?: Env; fetchImpl?: typeof fetch } = {},
): Promise<Response> {
  const result = readWorkerClientConfig(options.env ?? process.env);
  if (!result.ok) throw new WorkerNotConfiguredError(result.missing);
  if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Worker path must be absolute.');
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${result.config.secret}`);
  headers.delete('cookie');
  const fetchImpl = options.fetchImpl ?? fetch;
  return fetchImpl(`${result.config.baseUrl}${path}`, { ...init, headers, redirect: 'error' });
}

const OUTPUT_FILE = /^[A-Za-z0-9._-]{1,120}\.mp4$/;

export const isWorkerOutputFile = (name: string): boolean => OUTPUT_FILE.test(name) && !name.startsWith('.');

/**
 * Converts the worker's `videoUrl` (…/out/<file>.mp4) to the site's authenticated media route, so the
 * browser never talks to the worker. Returns null when the URL is not a worker output.
 */
export function toMediaPath(videoUrl: unknown): string | null {
  const file = outputFileOf(videoUrl);
  return file ? `/api/video/media/${file}` : null;
}

/** The worker path (`/out/<file>.mp4`) for a worker `videoUrl`, for server-side fetches; null otherwise. */
export function workerOutputPath(videoUrl: unknown): string | null {
  const file = outputFileOf(videoUrl);
  return file ? `/out/${file}` : null;
}

function outputFileOf(videoUrl: unknown): string | null {
  if (typeof videoUrl !== 'string') return null;
  try {
    const url = new URL(videoUrl, 'http://worker.invalid');
    const file = /^\/out\/([^/]+)$/.exec(url.pathname)?.[1];
    return file && isWorkerOutputFile(file) ? file : null;
  } catch {
    return null;
  }
}
