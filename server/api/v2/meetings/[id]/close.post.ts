import { defineHandler, getRouterParam } from 'nitro/h3';
import type { Principal } from '../../../../lib/auth/authorize';
import { handleCloseMeeting } from '../../../../lib/meetings/handler';

// POST /api/v2/meetings/:id/close：關閉會議，結論必填（需登入＋同源）。
export default defineHandler((event) =>
  handleCloseMeeting(event.req, getRouterParam(event, 'id') ?? '', (event.context as { auth?: Principal | null }).auth, process.env),
);
