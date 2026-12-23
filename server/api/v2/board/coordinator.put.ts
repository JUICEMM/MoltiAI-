import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../../lib/auth/authorize';
import { handleSetCoordinator } from '../../../lib/board/coordinator-handler';

// PUT /api/v2/board/coordinator（需登入＋同源）。
export default defineHandler((event) =>
  handleSetCoordinator(event.req, (event.context as { auth?: Principal | null }).auth, process.env),
);
