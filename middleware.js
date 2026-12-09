import {next} from '@vercel/functions';

export default function middleware() {
  return next();
}

export const config = {
  runtime: 'nodejs',
  matcher: '/((?!api/video/competitors).*)',
};
