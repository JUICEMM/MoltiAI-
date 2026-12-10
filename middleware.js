// Defense in depth at the edge. The authoritative check (signature, expiry, allowlist, CSRF Origin)
// runs in the Nitro middleware: server/middleware/00.auth.ts -> server/lib/auth/authorize.ts.
// Here we only reject /api/** requests that carry no credential at all. No path is excluded.
import { next } from '@vercel/functions';

const PUBLIC = new Set(['GET /api/v2/health', 'GET /api/auth/google/start', 'GET /api/auth/google/callback']);

export default function middleware(request) {
  const url = new URL(request.url);
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  const path = url.pathname.replace(/\/{2,}/g, '/').replace(/(.)\/+$/, '$1').toLowerCase();
  if (method === 'OPTIONS' || PUBLIC.has(`${method} ${path}`)) return next();
  const hasBearer = /^Bearer\s+\S+/i.test(request.headers.get('authorization') ?? '');
  const hasSession = /(?:^|;\s*)__Host-molti_session=/.test(request.headers.get('cookie') ?? '');
  if (hasBearer || hasSession) return next();
  return Response.json(
    { ok: false, error: { code: 'unauthenticated', message: 'Authentication required.' } },
    { status: 401, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', vary: 'Origin' } },
  );
}

export const config = {
  runtime: 'nodejs',
  matcher: '/api/:path*',
};
