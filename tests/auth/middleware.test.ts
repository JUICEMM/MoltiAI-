import { H3 } from 'nitro/h3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE } from '../../server/lib/auth/config';
import { createSessionToken } from '../../server/lib/auth/session';
import { handleHealth } from '../../server/lib/health';
import authMiddleware from '../../server/middleware/00.auth';

// Synthetic test-only secrets.
const SECRET = 'test-session-secret-0123456789abcdef-xyz';
const MACHINE = 'test-machine-token-0123456789abcdef-xyz';

function app() {
  const h3 = new H3();
  h3.use(authMiddleware);
  h3.get('/api/v2/health', () => handleHealth({}, { commit: 'abc1234', builtAt: '2026-12-10T00:00:00.000Z' }));
  h3.get('/api/agents/run', (event) => ({ ok: true, who: (event.context as { auth?: unknown }).auth }));
  h3.post('/api/video/analyze', () => ({ ok: true }));
  h3.get('/api/smoke', () => ({ ok: true }));
  h3.get('/war-room', () => 'spa');
  return h3;
}

const call = (path: string, init?: RequestInit) => app().request(`http://127.0.0.1:3000${path}`, init);
const session = () => `${SESSION_COOKIE}=${createSessionToken('owner@example.com', SECRET)}`;

describe('Nitro auth middleware (h3 integration)', () => {
  beforeEach(() => {
    vi.stubEnv('SESSION_SECRET', SECRET);
    vi.stubEnv('V2_MACHINE_TOKEN', MACHINE);
    vi.stubEnv('AUTH_ALLOWLIST', 'owner@example.com');
    vi.stubEnv('VERCEL_ENV', 'preview');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('serves the public health endpoint with only ok, commit and builtAt', async () => {
    const res = await call('/api/v2/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, commit: 'abc1234', builtAt: '2026-12-10T00:00:00.000Z' });
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('returns 401 JSON with security headers for unauthenticated API calls', async () => {
    for (const path of ['/api/agents/run', '/api/not-a-route']) {
      const res = await call(path);
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ ok: false, error: { code: 'unauthenticated' } });
      expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('lets allowlisted sessions and machine tokens through and exposes the principal', async () => {
    const userRes = await call('/api/agents/run', { headers: { cookie: session() } });
    expect(userRes.status).toBe(200);
    expect(await userRes.json()).toMatchObject({ who: { kind: 'user', email: 'owner@example.com' } });
    const machineRes = await call('/api/agents/run', { headers: { authorization: `Bearer ${MACHINE}` } });
    expect(machineRes.status).toBe(200);
  });

  it('blocks cross-site cookie writes and allows same-origin ones', async () => {
    const evil = await call('/api/video/analyze', { method: 'POST', headers: { cookie: session(), origin: 'https://evil.example' } });
    expect(evil.status).toBe(403);
    const same = await call('/api/video/analyze', { method: 'POST', headers: { cookie: session(), origin: 'http://127.0.0.1:3000' } });
    expect(same.status).toBe(200);
  });

  it('returns 404 for smoke endpoints in production even with a machine token', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    const res = await call('/api/smoke', { headers: { authorization: `Bearer ${MACHINE}` } });
    expect(res.status).toBe(404);
  });

  it('does not touch non-API routes', async () => {
    const res = await call('/war-room');
    expect(res.status).toBe(200);
  });
});

describe('handleHealth', () => {
  it('prefers VERCEL_GIT_COMMIT_SHA and never echoes other env values', async () => {
    const res = handleHealth({ VERCEL_GIT_COMMIT_SHA: 'deadbeefcafe', SESSION_SECRET: 'x'.repeat(40) }, { commit: 'old', builtAt: null });
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: true, commit: 'deadbeefcafe', builtAt: null });
    expect(text).not.toContain('xxxx');
  });
});
