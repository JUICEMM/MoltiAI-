import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { isTrustedDeploymentHost, OAUTH_TX_COOKIE, resolveRedirectUri, SESSION_COOKIE } from '../../server/lib/auth/config';
import { sha256Base64Url } from '../../server/lib/auth/crypto';
import { safeReturnTo } from '../../server/lib/auth/google';
import { handleGoogleCallback, handleGoogleStart, handleLogout, handleSession, type AuthDeps } from '../../server/lib/auth/handlers';
import { readSessionToken } from '../../server/lib/auth/session';

// Synthetic, test-only configuration. No real Google client or network is used.
const ENV = {
  GOOGLE_OAUTH_CLIENT_ID: 'test-client.apps.googleusercontent.com',
  GOOGLE_OAUTH_CLIENT_SECRET: 'test-client-secret',
  GOOGLE_OAUTH_REDIRECT_URI: 'https://preview.example.test/api/auth/google/callback',
  SESSION_SECRET: 'test-session-secret-0123456789abcdef-xyz',
  AUTH_ALLOWLIST: 'owner@example.com',
};
const NOW = new Date('2026-12-10T00:00:00Z');
const NOW_S = Math.floor(NOW.getTime() / 1000);

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;
let googleKey: KeyPair;
let attackerKey: KeyPair;
let jwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  googleKey = await generateKeyPair('RS256');
  attackerKey = await generateKeyPair('RS256');
  const jwk = await exportJWK(googleKey.publicKey);
  jwks = createLocalJWKSet({ keys: [{ ...jwk, kid: 'google-test', alg: 'RS256', use: 'sig' }] });
});

async function idToken(claims: JWTPayload, key: KeyPair['privateKey'] = googleKey.privateKey) {
  return new SignJWT({ email: 'owner@example.com', email_verified: true, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'google-test' })
    .setIssuer(typeof claims.iss === 'string' ? claims.iss : 'https://accounts.google.com')
    .setAudience(claims.aud ?? ENV.GOOGLE_OAUTH_CLIENT_ID)
    .setSubject('1234567890')
    .setIssuedAt(NOW_S)
    .setExpirationTime(typeof claims.exp === 'number' ? claims.exp : NOW_S + 3600)
    .sign(key);
}

function start(env = ENV, returnTo = '/war-room') {
  const res = handleGoogleStart(new Request(`https://preview.example.test/api/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`), env, { now: NOW });
  const location = new URL(res.headers.get('location') ?? 'https://invalid.test');
  const txCookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  return { res, location, txCookie, state: location.searchParams.get('state') ?? '', nonce: location.searchParams.get('nonce') ?? '' };
}

/** Runs the callback with a mocked token endpoint that returns `token(nonce)`. */
async function callback(token: (nonce: string) => Promise<string>, opts: { state?: string; env?: typeof ENV } = {}) {
  const s = start(opts.env ?? ENV);
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = new URLSearchParams(String(init.body));
    expect(sha256Base64Url(body.get('code_verifier') ?? '')).toBe(s.location.searchParams.get('code_challenge'));
    return new Response(JSON.stringify({ id_token: await token(s.nonce) }), { status: 200 });
  });
  const deps: AuthDeps = { now: NOW, jwks, fetch: fetchMock };
  const url = `https://preview.example.test/api/auth/google/callback?code=test-code&state=${encodeURIComponent(opts.state ?? s.state)}`;
  const res = await handleGoogleCallback(new Request(url, { headers: { cookie: s.txCookie } }), opts.env ?? ENV, deps);
  const cookies = res.headers.getSetCookie();
  return { res, cookies, sessionCookie: cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`) && !c.includes('Max-Age=0')), fetchMock };
}

describe('GET /api/auth/google/start', () => {
  it('redirects to Google with state, nonce, PKCE S256 and a signed transaction cookie', () => {
    const { res, location, txCookie } = start();
    expect(res.status).toBe(302);
    expect(location.origin + location.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('scope')).toBe('openid email');
    expect(location.searchParams.get('state')).toBeTruthy();
    expect(location.searchParams.get('nonce')).toBeTruthy();
    expect(txCookie.startsWith(`${OAUTH_TX_COOKIE}=`)).toBe(true);
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly; Secure; SameSite=Lax/);
  });

  it('returns 503 naming the missing variables (never values) when not configured', async () => {
    const res = handleGoogleStart(new Request('https://preview.example.test/api/auth/google/start'), {});
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('auth_not_configured');
    expect(body.error.message).toContain('GOOGLE_OAUTH_CLIENT_ID');
    expect(body.error.message).toContain('SESSION_SECRET');
  });

  it('prevents open redirects in returnTo', () => {
    expect(safeReturnTo('https://evil.example')).toBe('/');
    expect(safeReturnTo('//evil.example')).toBe('/');
    expect(safeReturnTo('/\\evil.example')).toBe('/');
    expect(safeReturnTo('/api/smoke')).toBe('/');
    expect(safeReturnTo('/war-room?x=1')).toBe('/war-room?x=1');
  });
});

describe('GET /api/auth/google/callback', () => {
  it('allowlisted account: 302 to returnTo with a signed 12h session cookie', async () => {
    const { res, sessionCookie } = await callback((nonce) => idToken({ nonce }));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/war-room');
    expect(sessionCookie).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    expect(sessionCookie).toContain('Max-Age=43200');
    const token = sessionCookie?.split(';')[0]?.slice(SESSION_COOKIE.length + 1) ?? '';
    expect(readSessionToken(token, ENV.SESSION_SECRET, NOW)?.email).toBe('owner@example.com');
  });

  it('matches the allowlist case-insensitively after trimming', async () => {
    const { res } = await callback((nonce) => idToken({ nonce, email: ' Owner@Example.COM ' }));
    expect(res.status).toBe(302);
  });

  it('non-allowlisted account: 403 and no session cookie, without disclosing the allowlist', async () => {
    const { res, sessionCookie } = await callback((nonce) => idToken({ nonce, email: 'outsider@example.com' }));
    expect(res.status).toBe(403);
    expect(sessionCookie).toBeUndefined();
    expect(await res.text()).not.toContain('owner@example.com');
  });

  it.each([
    ['forged signature', (nonce: string) => idToken({ nonce }, attackerKey.privateKey)],
    ['expired token', (nonce: string) => idToken({ nonce, exp: NOW_S - 3600 })],
    ['wrong audience', (nonce: string) => idToken({ nonce, aud: 'someone-else.apps.googleusercontent.com' })],
    ['wrong issuer', (nonce: string) => idToken({ nonce, iss: 'https://evil.example' })],
    ['nonce mismatch', () => idToken({ nonce: 'replayed-nonce' })],
    ['email not verified', (nonce: string) => idToken({ nonce, email_verified: false })],
    ['not a JWT', async () => 'not-a-jwt'],
  ])('rejects %s with 401 and no session cookie', async (_name, token) => {
    const { res, sessionCookie } = await callback(token);
    expect(res.status).toBe(401);
    expect(sessionCookie).toBeUndefined();
  });

  it('rejects a state mismatch before calling Google', async () => {
    const { res, fetchMock } = await callback((nonce) => idToken({ nonce }), { state: 'tampered-state' });
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a callback without the transaction cookie', async () => {
    const s = start();
    const res = await handleGoogleCallback(new Request(`https://preview.example.test/api/auth/google/callback?code=c&state=${s.state}`), ENV, { now: NOW, jwks });
    expect(res.status).toBe(401);
  });

  it('returns 503 when not configured', async () => {
    const res = await handleGoogleCallback(new Request('https://preview.example.test/api/auth/google/callback?code=c&state=s'), {});
    expect(res.status).toBe(503);
  });
});

describe('logout and session', () => {
  it('logout clears the session cookie', () => {
    expect(handleLogout().headers.get('set-cookie')).toMatch(new RegExp(`^${SESSION_COOKIE}=; Path=/; Max-Age=0`));
  });

  it('session returns 401 when signed out and the email when signed in', async () => {
    expect(handleSession(null).status).toBe(401);
    const res = handleSession({ kind: 'user', email: 'owner@example.com', issuedAt: 0, expiresAt: NOW_S + 60 });
    expect(await res.json()).toMatchObject({ ok: true, data: { email: 'owner@example.com' } });
  });
});

describe('redirect_uri follows the request host (host-only __Host- cookie)', () => {
  const BOARD = 'https://molti-ai-git-board-1216-integrated-dk6338-9131s-projects.vercel.app';

  it('trusted preview host: Google is sent back to the same host that set the cookie', () => {
    const res = handleGoogleStart(new Request(BOARD + '/api/auth/google/start?returnTo=/board'), ENV, { now: NOW });
    const loc = new URL(res.headers.get('location') ?? '');
    expect(loc.searchParams.get('redirect_uri')).toBe(BOARD + '/api/auth/google/callback');
    expect(res.headers.get('set-cookie')).toMatch(/^__Host-molti_oauth=[^;]+; Path=\/; Max-Age=600; HttpOnly; Secure; SameSite=Lax$/);
  });

  it('production host uses its own callback', () => {
    expect(resolveRedirectUri('https://molti-ai-drab.vercel.app/api/auth/google/start', 'https://x.test/api/auth/google/callback')).toBe('https://molti-ai-drab.vercel.app/api/auth/google/callback');
  });

  it.each([
    'https://molti-ai-evil.vercel.app/api/auth/google/start',
    'https://molti-ai-x-dk6338-9131s-projects.vercel.app.evil.test/api/auth/google/start',
    'https://evil-molti-ai-x-dk6338-9131s-projects.vercel.app/api/auth/google/start',
    'http://molti-ai-drab.vercel.app/api/auth/google/start',
    'https://molti-ai-drab.vercel.app:8443/api/auth/google/start',
    'https://preview.example.test/api/auth/google/start',
  ])('untrusted host %s falls back to GOOGLE_OAUTH_REDIRECT_URI', (u) => {
    expect(resolveRedirectUri(u, ENV.GOOGLE_OAUTH_REDIRECT_URI)).toBe(ENV.GOOGLE_OAUTH_REDIRECT_URI);
  });

  it('trusts the exact VERCEL_BRANCH_URL host', () => {
    expect(isTrustedDeploymentHost('custom-branch.example.app', { VERCEL_BRANCH_URL: 'custom-branch.example.app' })).toBe(true);
  });

  it('full flow on the board host: callback exchanges the code with the same redirect_uri and signs in', async () => {
    const res = handleGoogleStart(new Request(BOARD + '/api/auth/google/start?returnTo=/board'), ENV, { now: NOW });
    const loc = new URL(res.headers.get('location') ?? '');
    const txCookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const nonce = loc.searchParams.get('nonce') ?? '';
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      expect(new URLSearchParams(String(init.body)).get('redirect_uri')).toBe(BOARD + '/api/auth/google/callback');
      return new Response(JSON.stringify({ id_token: await idToken({ nonce }) }), { status: 200 });
    });
    const cb = await handleGoogleCallback(
      new Request(BOARD + '/api/auth/google/callback?code=c&state=' + encodeURIComponent(loc.searchParams.get('state') ?? ''), { headers: { cookie: txCookie } }),
      ENV,
      { now: NOW, jwks, fetch: fetchMock },
    );
    expect(cb.status).toBe(302);
    expect(cb.headers.get('location')).toBe('/board');
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('rejects a transaction cookie replayed on a different trusted host', async () => {
    const res = handleGoogleStart(new Request(BOARD + '/api/auth/google/start'), ENV, { now: NOW });
    const loc = new URL(res.headers.get('location') ?? '');
    const txCookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const other = 'https://molti-ai-drab.vercel.app/api/auth/google/callback?code=c&state=' + encodeURIComponent(loc.searchParams.get('state') ?? '');
    const cb = await handleGoogleCallback(new Request(other, { headers: { cookie: txCookie } }), ENV, { now: NOW, jwks });
    expect(cb.status).toBe(401);
  });
});
