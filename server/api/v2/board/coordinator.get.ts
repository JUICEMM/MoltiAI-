import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../../lib/auth/authorize';
import { handleGetCoordinator } from '../../../lib/board/coordinator-handler';

// GET /api/v2/board/coordinator（需登入）。
export default defineHandler((event) =>
  handleGetCoordinator(event.req.method, (event.context as { auth?: Principal | null }).auth, process.env),
);
