import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../lib/auth/authorize';
import { handleCreateMeeting } from '../../lib/meetings/handler';

// POST /api/v2/meetings：開新會議（需登入＋同源）。
export default defineHandler((event) =>
  handleCreateMeeting(event.req, (event.context as { auth?: Principal | null }).auth, process.env),
);
