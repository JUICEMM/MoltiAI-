import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../../lib/auth/authorize';
import { handleAgentActivity } from '../../../lib/agents/activity';

// 唯讀：只有 GET。登入檢查在 server/middleware/00.auth.ts。
export default defineHandler((event) =>
  handleAgentActivity(event.req.method, (event.context as { auth?: Principal | null }).auth, process.env),
);
