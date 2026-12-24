import { defineHandler, getRouterParam } from 'nitro/h3';
import type { Principal } from '../../../../lib/auth/authorize';
import { handleAiRespond } from '../../../../lib/meetings/respond';

// POST /api/v2/meetings/:id/respond：請指定 AI 即時回覆或叫醒 Webhook（需登入＋同源）。
export default defineHandler((event) =>
  handleAiRespond(event.req, getRouterParam(event, 'id') ?? '', (event.context as { auth?: Principal | null }).auth, process.env),
);
