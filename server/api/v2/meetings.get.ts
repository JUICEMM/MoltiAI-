import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../lib/auth/authorize';
import { handleGetRoom } from '../../lib/meetings/handler';

// GET /api/v2/meetings?meeting=<id>：會議列表與目前會議（需登入）。
export default defineHandler((event) =>
  handleGetRoom(event.req, (event.context as { auth?: Principal | null }).auth, process.env),
);
