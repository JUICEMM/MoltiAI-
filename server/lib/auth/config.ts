// Auth configuration. Only reads environment variable *names*; values are never logged or returned.
// Missing configuration always fails closed (401/503), never open.

export type Env = Readonly<Record<string, string | undefined>>;

export const PRODUCTION_ORIGIN = 'https://molti-ai-drab.vercel.app';
export const GOOGLE_CALLBACK_PATH = '/api/auth/google/callback';
const PRODUCTION_HOST = 'molti-ai-drab.vercel.app';
/** This Vercel project's preview hosts (branch and per-deployment URLs) under the team scope. */
const PREVIEW_HOST_PATTERN = /^molti-ai-[a-z0-9-]+-dk6338-9131s-projects\.vercel\.app$/;
export const DEFAULT_ALLOWLIST = 'michael@moltiai.com';
export const SESSION_COOKIE = '__Host-molti_session';
export const OAUTH_TX_COOKIE = '__Host-molti_oauth';
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
export const OAUTH_TX_TTL_SECONDS = 10 * 60;
/** HMAC secrets shorter than this are treated as not configured. */
export const MIN_SECRET_LENGTH = 32;

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface AuthConfig {
  sessionSecret: string | null;
  machineToken: string | null;
  grokToken: string | null;
  allowlist: ReadonlySet<string>;
  google: GoogleOAuthConfig | null;
  /** Names (never values) of variables required for Google sign-in that are missing or invalid. */
  missingForLogin: string[];
  isProduction: boolean;
}

const nonEmpty = (value: string | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export function parseAllowlist(raw: string | undefined): Set<string> {
  const source = nonEmpty(raw) ?? DEFAULT_ALLOWLIST;
  return new Set(source.split(',').map(normalizeEmail).filter(Boolean));
}

function validRedirectUri(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
    if (url.pathname !== GOOGLE_CALLBACK_PATH) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function readAuthConfig(env: Env): AuthConfig {
  const rawSecret = nonEmpty(env.SESSION_SECRET);
  const sessionSecret = rawSecret && rawSecret.length >= MIN_SECRET_LENGTH ? rawSecret : null;
  const clientId = nonEmpty(env.GOOGLE_OAUTH_CLIENT_ID);
  const clientSecret = nonEmpty(env.GOOGLE_OAUTH_CLIENT_SECRET);
  const redirectUri = validRedirectUri(nonEmpty(env.GOOGLE_OAUTH_REDIRECT_URI));

  const missingForLogin: string[] = [];
  if (!clientId) missingForLogin.push('GOOGLE_OAUTH_CLIENT_ID');
  if (!clientSecret) missingForLogin.push('GOOGLE_OAUTH_CLIENT_SECRET');
  if (!redirectUri) missingForLogin.push('GOOGLE_OAUTH_REDIRECT_URI');
  if (!sessionSecret) missingForLogin.push('SESSION_SECRET');

  const machineToken = nonEmpty(env.V2_MACHINE_TOKEN);
  return {
    sessionSecret,
    machineToken: machineToken && machineToken.length >= MIN_SECRET_LENGTH ? machineToken : null,
    grokToken: nonEmpty(env.GROK_API_TOKEN),
    allowlist: parseAllowlist(env.AUTH_ALLOWLIST),
    google: clientId && clientSecret && redirectUri ? { clientId, clientSecret, redirectUri } : null,
    missingForLogin,
    isProduction: env.VERCEL_ENV === 'production',
  };
}

/** Explicit CORS allowlist: the site's own deployment origins only. Never `*`, never reflected. */
export function allowedOrigins(env: Env): Set<string> {
  const origins = new Set<string>([PRODUCTION_ORIGIN]);
  for (const host of [env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL]) {
    const value = nonEmpty(host);
    if (value && /^[a-z0-9.-]+$/i.test(value)) origins.add(`https://${value.toLowerCase()}`);
  }
  const redirect = validRedirectUri(nonEmpty(env.GOOGLE_OAUTH_REDIRECT_URI));
  if (redirect) origins.add(new URL(redirect).origin);
  return origins;
}

/** True only for this project's own deployment hosts: production, its preview pattern, or Vercel's own URLs. */
export function isTrustedDeploymentHost(host: string, env: Env = {}): boolean {
  const h = host.trim().toLowerCase();
  if (!h || !/^[a-z0-9.-]+$/.test(h)) return false;
  if (h === PRODUCTION_HOST || PREVIEW_HOST_PATTERN.test(h)) return true;
  return [env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL].some((v) => nonEmpty(v)?.toLowerCase() === h);
}

/**
 * The OAuth callback must land on the same host that set the host-only `__Host-` transaction cookie,
 * otherwise the browser never sends it back and the callback fails with invalid_state.
 * Trusted deployment hosts get their own callback; anything else falls back to GOOGLE_OAUTH_REDIRECT_URI.
 */
export function resolveRedirectUri(requestUrl: string, fallback: string, env: Env = {}): string {
  try {
    const url = new URL(requestUrl);
    if (url.protocol === 'https:' && !url.port && isTrustedDeploymentHost(url.hostname, env)) {
      return `https://${url.hostname.toLowerCase()}${GOOGLE_CALLBACK_PATH}`;
    }
  } catch {
    // fall through to the configured URI
  }
  return fallback;
}
