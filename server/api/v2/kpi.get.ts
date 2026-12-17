import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../lib/auth/authorize';
import { handleKpi } from '../../lib/kpi/handler';

// 唯讀：只有 GET。登入檢查在 server/middleware/00.auth.ts；OIDC 標頭只用來向 Google 換唯讀權杖。
export default defineHandler((event) =>
  handleKpi(event.req.method, (event.context as { auth?: Principal | null }).auth, process.env, {
    oidcToken: event.req.headers.get('x-vercel-oidc-token'),
  }),
);
