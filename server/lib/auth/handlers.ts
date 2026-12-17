// Request -> Response handlers for the auth endpoints. Framework-agnostic so they can be unit-tested;
// Nitro routes under server/api/auth/** only adapt them.

import type { JWTVerifyGetKey } from 'jose';
import { OAUTH_TX_COOKIE, OAUTH_TX_TTL_SECONDS, readAuthConfig, resolveRedirectUri, SESSION_COOKIE, SESSION_TTL_SECONDS, type Env } from './config';
import { clearCookie, parseCookies, serializeCookie } from './cookies';
import { safeEqual } from './crypto';
import { createAuthStart, defaultGoogleJwks, exchangeCode, readTransaction, verifyGoogleIdToken, type FetchLike } from './google';
import type { Principal } from './authorize';
import { createSessionToken } from './session';
import { errorResponse, jsonResponse } from '../http';

export interface AuthDeps {
  now?: Date;
  fetch?: FetchLike;
  jwks?: JWTVerifyGetKey;
}

function notConfigured(missing: string[]): Response {
  return errorResponse(503, 'auth_not_configured', `Google sign-in is not configured on the server. Missing: ${missing.join(', ')}.`);
}

/** GET /api/auth/google/start — creates state, nonce and PKCE, then redirects to Google. */
export function handleGoogleStart(request: Request, env: Env, deps: AuthDeps = {}): Response {
  const config = readAuthConfig(env);
  if (!config.google || !config.sessionSecret) return notConfigured(config.missingForLogin);
  const returnTo = new URL(request.url).searchParams.get('returnTo');
  const redirectUri = resolveRedirectUri(request.url, config.google.redirectUri, env);
  const start = createAuthStart(config.google, config.sessionSecret, returnTo ?? '/', deps.now, redirectUri);
  const headers = new Headers({ location: start.redirectUrl, 'cache-control': 'no-store' });
  headers.append('set-cookie', serializeCookie(OAUTH_TX_COOKIE, start.txCookieValue, OAUTH_TX_TTL_SECONDS));
  return new Response(null, { status: 302, headers });
}

/** GET /api/auth/google/callback — verifies state, exchanges the code, verifies the ID token, checks the allowlist. */
export async function handleGoogleCallback(request: Request, env: Env, deps: AuthDeps = {}): Promise<Response> {
  const config = readAuthConfig(env);
  if (!config.google || !config.sessionSecret) return notConfigured(config.missingForLogin);
  const now = deps.now ?? new Date();
  const clearTx = { 'set-cookie': clearCookie(OAUTH_TX_COOKIE) };
  const fail = (status: number, code: string, message: string) => errorResponse(status, code, message, clearTx);

  const params = new URL(request.url).searchParams;
  if (params.get('error')) return fail(401, 'google_denied', 'Google sign-in was cancelled or denied.');

  const expectedRedirectUri = resolveRedirectUri(request.url, config.google.redirectUri, env);
  const tx = readTransaction(parseCookies(request.headers.get('cookie')).get(OAUTH_TX_COOKIE), config.sessionSecret, now, config.google.redirectUri);
  const state = params.get('state');
  const code = params.get('code');
  if (!tx || !state || !safeEqual(state, tx.state) || tx.redirectUri !== expectedRedirectUri) return fail(401, 'invalid_state', 'Sign-in session expired or state mismatch. Please try again.');
  if (!code) return fail(400, 'missing_code', 'Missing authorization code.');

  let email: string;
  try {
    const idToken = await exchangeCode(code, tx.verifier, { ...config.google, redirectUri: tx.redirectUri }, deps.fetch);
    email = await verifyGoogleIdToken(idToken, { clientId: config.google.clientId, nonce: tx.nonce, jwks: deps.jwks ?? defaultGoogleJwks(), now });
  } catch {
    return fail(401, 'invalid_id_token', 'Google sign-in could not be verified.');
  }

  // Not in allowlist: 403, no session cookie, and the allowlist itself is never disclosed.
  if (!config.allowlist.has(email)) return fail(403, 'forbidden', 'This Google account is not allowed to access this workspace.');

  const headers = new Headers({ location: tx.returnTo, 'cache-control': 'no-store' });
  headers.append('set-cookie', clearCookie(OAUTH_TX_COOKIE));
  headers.append('set-cookie', serializeCookie(SESSION_COOKIE, createSessionToken(email, config.sessionSecret, now), SESSION_TTL_SECONDS));
  return new Response(null, { status: 302, headers });
}

/**
 * POST /api/auth/logout — the auth middleware has already required a session and a same-site Origin.
 * `allSessionsRevoked` is true only when the sign-out time was recorded server-side (needs DATABASE_URL).
 */
export function handleLogout(result: { allSessionsRevoked: boolean } = { allSessionsRevoked: false }): Response {
  return jsonResponse(200, { ok: true, data: { signedOut: true, allSessionsRevoked: result.allSessionsRevoked } }, { 'set-cookie': clearCookie(SESSION_COOKIE) });
}

/** GET /api/auth/session — current principal (the middleware returns 401 before this when signed out). */
export function handleSession(principal: Principal | null | undefined): Response {
  if (!principal) return errorResponse(401, 'unauthenticated', 'Authentication required.');
  if (principal.kind === 'machine') return jsonResponse(200, { ok: true, data: { kind: 'machine' } });
  return jsonResponse(200, { ok: true, data: { kind: 'user', email: principal.email, expiresAt: new Date(principal.expiresAt * 1000).toISOString() } });
}
