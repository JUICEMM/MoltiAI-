import { defineHandler, getRouterParam } from 'nitro/h3';
import type { Principal } from '../../../../../../lib/auth/authorize';
import { handleReplyToDecision } from '../../../../../../lib/meetings/handler';

// POST /api/v2/meetings/:id/messages/:msgId/reply：老闆回覆單一待拍板事項（需登入＋同源）。
export default defineHandler((event) =>
  handleReplyToDecision(
    event.req,
    getRouterParam(event, 'id') ?? '',
    getRouterParam(event, 'msgId') ?? '',
    (event.context as { auth?: Principal | null }).auth,
    process.env,
  ),
);
