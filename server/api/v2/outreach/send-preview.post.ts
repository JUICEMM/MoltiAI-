import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../../lib/auth/authorize';
import { handleSendPreview } from '../../../lib/outreach/handler';

// 一鍵寄出前的確認內容：只讀 Gmail 寄件備份與草稿匣，不建立、不寄出。
export default defineHandler((event) =>
  handleSendPreview(event.req, (event.context as { auth?: Principal | null }).auth, process.env, { oidcToken: event.req.headers.get('x-vercel-oidc-token') }),
);
