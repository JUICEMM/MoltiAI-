// Global middleware: every /api/** request is authorized here before any route handler runs.
// Public exceptions are limited to GET /api/v2/health and the Google login flow (see authorize.ts).

import { defineMiddleware } from 'nitro/h3';
import { authorizeApiRequest, isApiPath, type Principal } from '../lib/auth/authorize';

export default defineMiddleware((event, next) => {
  if (!isApiPath(event.url.pathname)) return next();
  const decision = authorizeApiRequest(event.req, process.env);
  if (!decision.ok) return decision.response;
  for (const [name, value] of decision.headers) {
    event.res.headers.set(name, value);
    event.res.errHeaders.set(name, value);
  }
  (event.context as { auth?: Principal | null }).auth = decision.principal;
  return next();
});
