import {next} from '@vercel/functions';

export default async function middleware(request) {
  const user = process.env.INTERNAL_USER;
  const password = process.env.INTERNAL_PASSWORD;
  if (!user || !password) return new Response('Access not configured', {status: 503});

  const bytes = new TextEncoder().encode(`${user}:${password}`);
  const expected = `Basic ${btoa(String.fromCharCode(...bytes))}`;
  if (request.headers.get('authorization') === expected) return next();

  return new Response('Authentication required', {
    status: 401,
    headers: {'WWW-Authenticate': 'Basic realm="MoltiAI Internal", charset="UTF-8"'},
  });
}

export const config = {
  runtime: 'nodejs',
  matcher: '/((?!api/video/competitors).*)',
};
