import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../lib/auth/authorize';
import { handleLeads } from '../../lib/leads/handler';

// 唯讀：只有 GET。登入檢查在 server/middleware/00.auth.ts。
export default defineHandler((event) =>
  handleLeads(event.req.method, (event.context as { auth?: Principal | null }).auth, process.env),
);
