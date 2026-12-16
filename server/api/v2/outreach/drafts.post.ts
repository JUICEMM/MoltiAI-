import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../../lib/auth/authorize';
import { handleCreateDrafts } from '../../../lib/outreach/handler';

// 建立 Gmail 草稿（不寄出）。登入與同源檢查在 server/middleware/00.auth.ts。
export default defineHandler((event) =>
  handleCreateDrafts(event.req, (event.context as { auth?: Principal | null }).auth, process.env, { oidcToken: event.req.headers.get('x-vercel-oidc-token') }),
);
