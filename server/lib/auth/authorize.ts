// Central authorization for every /api/** request. Pure function of (Request, env, now) so it can be
// unit-tested without a server. The Nitro middleware (server/middleware/00.auth.ts) is a thin adapter.

import { allowedOrigins, readAuthConfig, SESSION_COOKIE, type AuthConfig, type Env } from './config';
import { parseCookies } from './cookies';
import { safeEqual } from './crypto';
import { readSessionToken } from './session';
import { MCP_MEETING_PATH, verifyMcpMeetingToken } from '../meetings/mcp-auth';
import { errorResponse } from '../http';
import { API_SECURITY_HEADERS } from '../security-headers';

export type Principal =
  | { kind: 'user'; email: string; issuedAt: number; expiresAt: number }
  | { kind: 'machine'; name: 'v2' | 'grok' | 'mcp-meeting' };

export type RoutePolicy = 'public' | 'authenticated' | 'machine-only' | 'disabled';

export type AuthDecision =
  | { ok: true; principal: Principal | null; headers: Headers }
  | { ok: false; response: Response };

const PUBLIC_ROUTES: ReadonlyArray<readonly [method: string, path: string]> = [
  ['GET', '/api/v2/health'],
  ['GET', '/api/auth/google/start'],
  ['GET', '/api/auth/google/callback'],
];

/** Legacy smoke endpoints call paid/side-effecting services: removed in production, machine-only elsewhere. */
const SMOKE_ROUTES = new Set(['/api/smoke', '/api/smoke-v2', '/api/smoke-platforms', '/api/autopilot-smoke']);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const normalizePath = (pathname: string): string => {
  const collapsed = pathname.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed;
};

export const isApiPath = (pathname: string): boolean => {
  const p = normalizePath(pathname).toLowerCase();
  return p === '/api' || p.startsWith('/api/');
};

export function routePolicy(method: string, pathname: string, config: Pick<AuthConfig, 'isProduction'>): RoutePolicy {
  const path = normalizePath(pathname).toLowerCase();
  const m = method === 'HEAD' ? 'GET' : method;
  if (PUBLIC_ROUTES.some(([pm, pp]) => pm === m && pp === path)) return 'public';
  if (SMOKE_ROUTES.has(path)) return config.isProduction ? 'disabled' : 'machine-only';
  return 'authenticated';
}

function corsHeaders(origin: string | null, allowed: boolean): Headers {
  const headers = new Headers(API_SECURITY_HEADERS);
  headers.set('vary', 'Origin');
  if (origin && allowed) {
    headers.set('access-control-allow-origin', origin);
    headers.set('access-control-allow-credentials', 'true');
  }
  return headers;
}

function bearerToken(request: Request): string | null {
  const value = request.headers.get('authorization');
  if (!value) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(value);
  return match?.[1] ?? '';
}

export function authorizeApiRequest(request: Request, env: Env, now = new Date()): AuthDecision {
  const config = readAuthConfig(env);
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const origin = request.headers.get('origin');
  const sameOrigin = origin !== null && origin === url.origin;
  const originAllowed = origin !== null && (sameOrigin || allowedOrigins(env).has(origin));
  const headers = corsHeaders(origin, originAllowed && !sameOrigin);
  const deny = (status: number, code: string, message: string): AuthDecision => ({
    ok: false,
    response: errorResponse(status, code, message, headers),
  });

  // CORS preflight: only for allowlisted origins; never reflects arbitrary origins.
  if (method === 'OPTIONS') {
    if (!origin || !originAllowed) return deny(403, 'origin_not_allowed', 'Origin is not allowed.');
    headers.set('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    headers.set('access-control-allow-headers', 'content-type, authorization');
    headers.set('access-control-max-age', '600');
    return { ok: false, response: new Response(null, { status: 204, headers }) };
  }

  // Cross-origin writes from non-allowlisted origins are rejected regardless of credentials.
  if (!SAFE_METHODS.has(method) && origin !== null && !originAllowed) {
    return deny(403, 'origin_not_allowed', 'Origin is not allowed.');
  }

  const policy = routePolicy(method, url.pathname, config);
  if (policy === 'public') return { ok: true, principal: null, headers };
  if (policy === 'disabled') return deny(404, 'not_found', 'Not found.');

  // The meeting-room MCP endpoint has its own token. Nothing else opens it, and it opens nothing else.
  if (normalizePath(url.pathname).toLowerCase() === MCP_MEETING_PATH) {
    if (verifyMcpMeetingToken(request.headers.get('authorization'), env)) {
      return { ok: true, principal: { kind: 'machine', name: 'mcp-meeting' }, headers };
    }
    headers.set('www-authenticate', 'Bearer');
    return deny(401, 'invalid_token', 'A valid meeting-room MCP bearer token is required.');
  }

  const token = bearerToken(request);
  if (token !== null) {
    if (token && config.machineToken && safeEqual(token, config.machineToken)) {
      return { ok: true, principal: { kind: 'machine', name: 'v2' }, headers };
    }
    // Legacy Grok bridge keeps its own token, accepted only on /api/grok/**; the handler re-verifies it.
    const isGrokPath = normalizePath(url.pathname).toLowerCase().startsWith('/api/grok/');
    if (token && isGrokPath && policy === 'authenticated' && config.grokToken && safeEqual(token, config.grokToken)) {
      return { ok: true, principal: { kind: 'machine', name: 'grok' }, headers };
    }
    if (!config.machineToken && !(isGrokPath && config.grokToken)) {
      return deny(503, 'auth_not_configured', 'Machine authentication is not configured on the server (V2_MACHINE_TOKEN).');
    }
    return deny(401, 'invalid_token', 'Invalid bearer token.');
  }

  const sessionCookie = parseCookies(request.headers.get('cookie')).get(SESSION_COOKIE);
  if (sessionCookie) {
    if (!config.sessionSecret) {
      return deny(503, 'auth_not_configured', 'Sign-in is not configured on the server (SESSION_SECRET).');
    }
    const session = readSessionToken(sessionCookie, config.sessionSecret, now);
    if (!session) return deny(401, 'invalid_session', 'Session is invalid or expired. Please sign in again.');
    // Removing an address from AUTH_ALLOWLIST revokes existing sessions immediately.
    if (!config.allowlist.has(session.email)) return deny(403, 'forbidden', 'This account is not allowed.');
    if (policy === 'machine-only') return deny(403, 'machine_only', 'This endpoint only accepts machine credentials.');
    // CSRF: cookie-authenticated writes must come from our own origin.
    if (!SAFE_METHODS.has(method) && !originAllowed) {
      return deny(403, 'origin_required', 'A same-site Origin header is required for this request.');
    }
    return { ok: true, principal: { kind: 'user', email: session.email, issuedAt: session.issuedAt, expiresAt: session.expiresAt }, headers };
  }

  const hint = config.sessionSecret ? '' : ' (sign-in is not configured on the server yet)';
  return deny(401, 'unauthenticated', `Authentication required${hint}.`);
}
