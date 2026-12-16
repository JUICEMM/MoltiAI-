import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../lib/auth/authorize';
import { handleLeads } from '../../lib/leads/handler';

// 唯讀：只有 GET。登入檢查在 server/middleware/00.auth.ts。
// Vercel 在每次請求帶 x-vercel-oidc-token 標頭；無金鑰模式用它向 Google 換唯讀權杖（標頭不記錄、不回傳）。
export default defineHandler((event) =>
  handleLeads(event.req.method, (event.context as { auth?: Principal | null }).auth, process.env, {
    oidcToken: event.req.headers.get('x-vercel-oidc-token'),
  }),
);
