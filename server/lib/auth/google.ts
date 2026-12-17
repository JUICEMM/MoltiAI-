// Google OAuth 2.0 Authorization Code flow with PKCE, state and nonce.
// ID tokens are verified on the server with `jose` against Google's JWKS:
// signature (RS256), iss, aud (= client id), exp, nonce, email_verified === true.

import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { normalizeEmail, OAUTH_TX_TTL_SECONDS, type GoogleOAuthConfig } from './config';
import { randomToken, safeEqual, sha256Base64Url, signPayload, verifyPayload } from './crypto';

export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

const TX_PURPOSE = 'molti.oauth-tx.v1';

export interface OAuthTransaction {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
  /** The redirect_uri sent to Google; the code exchange must reuse exactly this value. */
  redirectUri: string;
  exp: number;
}

/** Only same-site relative paths are accepted as post-login destinations (no open redirect). */
export function safeReturnTo(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  const hasControlChar = [...value].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f);
  if (hasControlChar || value.startsWith('/api/')) return '/';
  return value.slice(0, 512);
}

export function createAuthStart(config: GoogleOAuthConfig, secret: string, returnTo: string, now = new Date(), redirectUri = config.redirectUri) {
  const tx: OAuthTransaction = {
    state: randomToken(),
    nonce: randomToken(),
    verifier: randomToken(48),
    returnTo: safeReturnTo(returnTo),
    redirectUri,
    exp: Math.floor(now.getTime() / 1000) + OAUTH_TX_TTL_SECONDS,
  };
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email',
    state: tx.state,
    nonce: tx.nonce,
    code_challenge: sha256Base64Url(tx.verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return { redirectUrl: url.toString(), txCookieValue: signPayload({ ...tx }, secret, TX_PURPOSE), tx };
}

export function readTransaction(value: string | undefined, secret: string, now = new Date(), fallbackRedirectUri = ''): OAuthTransaction | null {
  if (!value) return null;
  const p = verifyPayload(value, secret, TX_PURPOSE);
  if (!p) return null;
  const { state, nonce, verifier, returnTo, exp } = p;
  const redirectUri = typeof p.redirectUri === 'string' && p.redirectUri ? p.redirectUri : fallbackRedirectUri;
  if (typeof state !== 'string' || typeof nonce !== 'string' || typeof verifier !== 'string') return null;
  if (typeof returnTo !== 'string' || typeof exp !== 'number' || exp <= Math.floor(now.getTime() / 1000)) return null;
  return { state, nonce, verifier, returnTo: safeReturnTo(returnTo), redirectUri, exp };
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Exchanges the authorization code for tokens; returns the raw ID token (never logged). */
export async function exchangeCode(code: string, verifier: string, config: GoogleOAuthConfig, fetchImpl: FetchLike = fetch): Promise<string> {
  const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`token_exchange_failed:${response.status}`);
  const body: unknown = await response.json();
  const idToken = body && typeof body === 'object' ? (body as Record<string, unknown>).id_token : undefined;
  if (typeof idToken !== 'string' || !idToken) throw new Error('token_exchange_failed:no_id_token');
  return idToken;
}

let googleJwks: JWTVerifyGetKey | null = null;
export const defaultGoogleJwks = (): JWTVerifyGetKey => (googleJwks ??= createRemoteJWKSet(new URL(GOOGLE_JWKS_URL), { timeoutDuration: 10_000 }));

export class IdTokenError extends Error {}

/** Verifies a Google ID token and returns the normalized, verified email address. */
export async function verifyGoogleIdToken(
  idToken: string,
  options: { clientId: string; nonce: string; jwks: JWTVerifyGetKey; now?: Date },
): Promise<string> {
  let payload: Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(idToken, options.jwks, {
      issuer: GOOGLE_ISSUERS,
      audience: options.clientId,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'sub'],
      currentDate: options.now,
      clockTolerance: 5,
    }));
  } catch {
    throw new IdTokenError('invalid_id_token');
  }
  if (typeof payload.nonce !== 'string' || !safeEqual(payload.nonce, options.nonce)) throw new IdTokenError('nonce_mismatch');
  if (payload.email_verified !== true) throw new IdTokenError('email_not_verified');
  if (typeof payload.email !== 'string' || !payload.email.includes('@')) throw new IdTokenError('email_missing');
  return normalizeEmail(payload.email);
}
