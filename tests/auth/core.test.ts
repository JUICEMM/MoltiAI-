import { describe, expect, it } from 'vitest';
import { authorizeApiRequest, routePolicy } from '../../server/lib/auth/authorize';
import { allowedOrigins, parseAllowlist, readAuthConfig, SESSION_COOKIE } from '../../server/lib/auth/config';
import { createSessionToken, readSessionToken } from '../../server/lib/auth/session';

// Synthetic test-only secrets (not real credentials).
const SECRET = 'test-session-secret-0123456789abcdef-xyz';
const MACHINE = 'test-machine-token-0123456789abcdef-xyz';
const GROK = 'test-grok-token';
const ENV = { SESSION_SECRET: SECRET, V2_MACHINE_TOKEN: MACHINE, GROK_API_TOKEN: GROK, AUTH_ALLOWLIST: 'Owner@Example.com, second@example.com' };
const BASE = 'https://preview.example.test';
const NOW = new Date('2026-12-10T00:00:00Z');

const req = (path: string, init: RequestInit = {}) => new Request(`${BASE}${path}`, init);
const cookieFor = (email: string, secret = SECRET, now = NOW) => `${SESSION_COOKIE}=${createSessionToken(email, secret, now)}`;
const status = (decision: ReturnType<typeof authorizeApiRequest>) => (decision.ok ? 200 : decision.response.status);

describe('config', () => {
  it('normalizes the allowlist and defaults to michael@moltiai.com', () => {
    expect([...parseAllowlist(' A@B.com ,c@d.com,,')]).toEqual(['a@b.com', 'c@d.com']);
    expect([...parseAllowlist(undefined)]).toEqual(['michael@moltiai.com']);
  });

  it('treats short secrets as not configured and lists only missing variable names', () => {
    const config = readAuthConfig({ SESSION_SECRET: 'short', GOOGLE_OAUTH_CLIENT_ID: 'id' });
    expect(config.sessionSecret).toBeNull();
    expect(config.google).toBeNull();
    expect(config.missingForLogin).toEqual(['GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_OAUTH_REDIRECT_URI', 'SESSION_SECRET']);
  });

  it('builds an explicit origin allowlist (no wildcard)', () => {
    const origins = allowedOrigins({ VERCEL_BRANCH_URL: 'molti-git-branch.vercel.app' });
    expect(origins.has('https://molti-ai-drab.vercel.app')).toBe(true);
    expect(origins.has('https://molti-git-branch.vercel.app')).toBe(true);
    expect(origins.has('*')).toBe(false);
  });
});

describe('session cookie', () => {
  it('round-trips and expires after 12 hours', () => {
    const token = createSessionToken('Owner@Example.com', SECRET, NOW);
    expect(readSessionToken(token, SECRET, NOW)?.email).toBe('owner@example.com');
    expect(readSessionToken(token, SECRET, new Date(NOW.getTime() + 12 * 3600 * 1000))).toBeNull();
  });

  it('rejects tampered payloads, tampered signatures and other secrets', () => {
    const token = createSessionToken('owner@example.com', SECRET, NOW);
    const [payload, signature] = token.split('.') as [string, string];
    const forged = Buffer.from(JSON.stringify({ v: 1, email: 'attacker@example.com', iat: 0, exp: 9e9 })).toString('base64url');
    expect(readSessionToken(`${forged}.${signature}`, SECRET, NOW)).toBeNull();
    expect(readSessionToken(`${payload}.${signature.slice(0, -2)}AA`, SECRET, NOW)).toBeNull();
    expect(readSessionToken(token, `${SECRET}-other`, NOW)).toBeNull();
    expect(readSessionToken('garbage', SECRET, NOW)).toBeNull();
  });
});

describe('authorizeApiRequest', () => {
  it('keeps health and the login flow public', () => {
    expect(status(authorizeApiRequest(req('/api/v2/health'), {}, NOW))).toBe(200);
    expect(status(authorizeApiRequest(req('/api/auth/google/start'), {}, NOW))).toBe(200);
    expect(status(authorizeApiRequest(req('/api/auth/google/callback'), {}, NOW))).toBe(200);
    expect(routePolicy('POST', '/api/v2/health', { isProduction: false })).toBe('authenticated');
  });

  it.each(['/api/agents/run', '/api/video/analyze', '/api/video/competitors', '/api/grok/health', '/api/auth/session', '/api/v2/agents', '/API/Agents/Run', '/api//agents/run/'])(
    'returns 401 without credentials: %s',
    async (path) => {
      const decision = authorizeApiRequest(req(path), ENV, NOW);
      expect(status(decision)).toBe(401);
      if (!decision.ok) expect(await decision.response.json()).toMatchObject({ ok: false, error: { code: 'unauthenticated' } });
    },
  );

  it('fails closed with 401 when nothing is configured', () => {
    expect(status(authorizeApiRequest(req('/api/agents/run'), {}, NOW))).toBe(401);
  });

  it('returns 503 (not configured) when a cookie arrives but SESSION_SECRET is missing', () => {
    const decision = authorizeApiRequest(req('/api/agents/run', { headers: { cookie: cookieFor('owner@example.com') } }), {}, NOW);
    expect(status(decision)).toBe(503);
  });

  it('accepts a valid session for an allowlisted account', () => {
    const decision = authorizeApiRequest(req('/api/agents/run', { headers: { cookie: cookieFor('owner@example.com') } }), ENV, NOW);
    expect(decision.ok && decision.principal).toMatchObject({ kind: 'user', email: 'owner@example.com' });
  });

  it('returns 403 when the session email is no longer in AUTH_ALLOWLIST', () => {
    const decision = authorizeApiRequest(req('/api/agents/run', { headers: { cookie: cookieFor('outsider@example.com') } }), ENV, NOW);
    expect(status(decision)).toBe(403);
  });

  it('returns 401 for tampered or expired session cookies', () => {
    const tampered = `${cookieFor('owner@example.com')}x`;
    expect(status(authorizeApiRequest(req('/api/agents/run', { headers: { cookie: tampered } }), ENV, NOW))).toBe(401);
    const old = cookieFor('owner@example.com', SECRET, new Date(NOW.getTime() - 13 * 3600 * 1000));
    expect(status(authorizeApiRequest(req('/api/agents/run', { headers: { cookie: old } }), ENV, NOW))).toBe(401);
  });

  it('requires an allowed Origin for cookie-authenticated writes (CSRF)', () => {
    const cookie = cookieFor('owner@example.com');
    const post = (headers: Record<string, string>) => authorizeApiRequest(req('/api/agents/run', { method: 'POST', headers: { cookie, ...headers } }), ENV, NOW);
    expect(status(post({}))).toBe(403);
    expect(status(post({ origin: 'https://evil.example' }))).toBe(403);
    expect(status(post({ origin: BASE }))).toBe(200);
  });

  it('accepts the machine token and rejects wrong tokens with 401', () => {
    const ok = authorizeApiRequest(req('/api/agents/run', { headers: { authorization: `Bearer ${MACHINE}` } }), ENV, NOW);
    expect(ok.ok && ok.principal).toEqual({ kind: 'machine', name: 'v2' });
    expect(status(authorizeApiRequest(req('/api/agents/run', { headers: { authorization: 'Bearer wrong' } }), ENV, NOW))).toBe(401);
  });

  it('accepts GROK_API_TOKEN only on /api/grok/**', () => {
    const headers = { authorization: `Bearer ${GROK}` };
    expect(status(authorizeApiRequest(req('/api/grok/tasks', { method: 'POST', headers }), ENV, NOW))).toBe(200);
    expect(status(authorizeApiRequest(req('/api/agents/run', { headers }), ENV, NOW))).toBe(401);
  });

  it('disables smoke endpoints in production and makes them machine-only elsewhere', () => {
    const cookie = cookieFor('owner@example.com');
    expect(status(authorizeApiRequest(req('/api/smoke', { headers: { authorization: `Bearer ${MACHINE}` } }), { ...ENV, VERCEL_ENV: 'production' }, NOW))).toBe(404);
    expect(status(authorizeApiRequest(req('/api/smoke', { headers: { cookie } }), ENV, NOW))).toBe(403);
    expect(status(authorizeApiRequest(req('/api/smoke-v2', { headers: { authorization: `Bearer ${MACHINE}` } }), ENV, NOW))).toBe(200);
  });

  it('never reflects arbitrary origins and only answers preflight for allowlisted origins', () => {
    const evil = authorizeApiRequest(req('/api/agents/run', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }), ENV, NOW);
    expect(status(evil)).toBe(403);
    if (!evil.ok) expect(evil.response.headers.get('access-control-allow-origin')).toBeNull();

    const good = authorizeApiRequest(req('/api/agents/run', { method: 'OPTIONS', headers: { origin: 'https://molti-ai-drab.vercel.app' } }), ENV, NOW);
    expect(status(good)).toBe(204);
    if (!good.ok) expect(good.response.headers.get('access-control-allow-origin')).toBe('https://molti-ai-drab.vercel.app');

    const plain = authorizeApiRequest(req('/api/v2/health', { headers: { origin: 'https://evil.example' } }), ENV, NOW);
    expect(plain.ok && plain.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('attaches security headers to every decision', () => {
    const decision = authorizeApiRequest(req('/api/agents/run'), ENV, NOW);
    const headers = decision.ok ? decision.headers : decision.response.headers;
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });
});
