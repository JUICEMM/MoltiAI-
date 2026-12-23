import { defineHandler, getRouterParam } from 'nitro/h3';
import type { Principal } from '../../../../lib/auth/authorize';
import { handleMarkRead } from '../../../../lib/meetings/handler';

// POST /api/v2/meetings/:id/read：老闆標已讀（需登入＋同源）。
export default defineHandler((event) =>
  handleMarkRead(event.req, getRouterParam(event, 'id') ?? '', (event.context as { auth?: Principal | null }).auth, process.env),
);
