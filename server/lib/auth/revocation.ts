// Server-side sign-out. Runs after authorizeApiRequest() for signed-in users (see server/middleware/00.auth.ts).
// - DATABASE_URL set: a session issued at or before the account's sign-out time is rejected (401).
// - DATABASE_URL not set: revocation is unavailable; the session stays valid until it expires (12 h) and the
//   sign-out response says so (allSessionsRevoked=false). This is reported, not hidden.
// - Table auth_session_cutoff missing (migration 0002 not applied): treated like no database (see above).
// - Any other database error while checking: fail closed (503), like the budget guard.

import { getSqlClient, type Env, type SqlClient } from '../../../services/db/client';
import { getSessionCutoff, setSessionCutoff } from '../../../services/db/session-cutoff';
import type { Principal } from './authorize';
import { clearCookie } from './cookies';
import { SESSION_COOKIE } from './config';
import { errorResponse } from '../http';

export interface RevocationDeps {
  client?: SqlClient | null;
}

function resolveClient(env: Env, deps: RevocationDeps): SqlClient | null {
  if (deps.client !== undefined) return deps.client;
  const access = getSqlClient(env);
  return access.ok ? access.client : null;
}

/** Postgres "undefined_table" (42P01) for auth_session_cutoff. */
export function isMissingCutoffTable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  // Only this table: a 42P01 about any other relation must still fail closed.
  const namesCutoffTable = typeof message === 'string' && /relation "?(?:public\.)?auth_session_cutoff"? does not exist/i.test(message);
  return namesCutoffTable && (code === undefined || code === '42P01');
}

/** Returns a rejection response if the user's session was signed out, otherwise null. */
export async function rejectIfRevoked(principal: Principal | null, env: Env, headers: Headers, deps: RevocationDeps = {}): Promise<Response | null> {
  if (!principal || principal.kind !== 'user') return null;
  const client = resolveClient(env, deps);
  if (!client) return null;
  let cutoff: number | null;
  try {
    cutoff = await getSessionCutoff(client, principal.email);
  } catch (error) {
    // Migration 0002 not applied yet: revocation is unavailable, same as having no database.
    // Sign-out then reports allSessionsRevoked=false. Any other database error still fails closed.
    if (isMissingCutoffTable(error)) return null;
    return errorResponse(503, 'session_check_failed', 'Could not verify the session right now. Please try again.', headers);
  }
  if (cutoff !== null && principal.issuedAt <= cutoff) {
    const h = new Headers(headers);
    h.append('set-cookie', clearCookie(SESSION_COOKIE));
    return errorResponse(401, 'session_revoked', 'This session was signed out. Please sign in again.', h);
  }
  return null;
}

/** POST /api/auth/logout: records the sign-out time (when a database is configured) and clears the cookie. */
export async function signOutPrincipal(principal: Principal | null | undefined, env: Env, now = new Date(), deps: RevocationDeps = {}): Promise<{ allSessionsRevoked: boolean }> {
  if (!principal || principal.kind !== 'user') return { allSessionsRevoked: false };
  const client = resolveClient(env, deps);
  if (!client) return { allSessionsRevoked: false };
  try {
    await setSessionCutoff(client, principal.email, Math.floor(now.getTime() / 1000));
    return { allSessionsRevoked: true };
  } catch {
    // Signing out must still clear the cookie even if the database is unavailable.
    return { allSessionsRevoked: false };
  }
}
