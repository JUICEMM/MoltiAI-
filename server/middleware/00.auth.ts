// Global middleware: every /api/** request is authorized here before any route handler runs.
// Public exceptions are limited to GET /api/v2/health and the Google login flow (see authorize.ts).
// Signed-in users are also checked against server-side sign-out (see revocation.ts).

import { defineMiddleware } from 'nitro/h3';
import { authorizeApiRequest, isApiPath, type Principal } from '../lib/auth/authorize';
import { rejectIfRevoked } from '../lib/auth/revocation';

export default defineMiddleware(async (event, next) => {
  if (!isApiPath(event.url.pathname)) return next();
  const decision = authorizeApiRequest(event.req, process.env);
  if (!decision.ok) return decision.response;
  const revoked = await rejectIfRevoked(decision.principal, process.env, decision.headers);
  if (revoked) return revoked;
  for (const [name, value] of decision.headers) {
    event.res.headers.set(name, value);
    event.res.errHeaders.set(name, value);
  }
  (event.context as { auth?: Principal | null }).auth = decision.principal;
  return next();
});
