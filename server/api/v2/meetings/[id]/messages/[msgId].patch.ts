import { defineHandler, getRouterParam } from 'nitro/h3';
import type { Principal } from '../../../../../lib/auth/authorize';
import { handleResolveDecision } from '../../../../../lib/meetings/handler';

// PATCH /api/v2/meetings/:id/messages/:msgId：老闆拍板（需登入＋同源）。
export default defineHandler((event) =>
  handleResolveDecision(event.req, getRouterParam(event, 'id') ?? '', getRouterParam(event, 'msgId') ?? '', (event.context as { auth?: Principal | null }).auth, process.env),
);
