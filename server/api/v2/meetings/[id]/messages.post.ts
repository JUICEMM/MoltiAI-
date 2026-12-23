import { defineHandler, getRouterParam } from 'nitro/h3';
import type { Principal } from '../../../../lib/auth/authorize';
import { handlePostMessage } from '../../../../lib/meetings/handler';

// POST /api/v2/meetings/:id/messages：發言（需登入＋同源）。
export default defineHandler((event) =>
  handlePostMessage(event.req, getRouterParam(event, 'id') ?? '', (event.context as { auth?: Principal | null }).auth, process.env),
);
