import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../../lib/auth/authorize';
import { handleSendBatch } from '../../../lib/outreach/handler';

// 一鍵全部寄出：登入者在確認框按「確定寄出」後，建立需要的草稿並寄出確認框顯示的那批。
export default defineHandler((event) =>
  handleSendBatch(event.req, (event.context as { auth?: Principal | null }).auth, process.env, { oidcToken: event.req.headers.get('x-vercel-oidc-token') }),
);
