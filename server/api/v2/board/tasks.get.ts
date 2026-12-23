import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../../lib/auth/authorize';
import { handleListTasks } from '../../../lib/board/tasks-handler';

// GET /api/v2/board/tasks：列出派工單（需登入）。
export default defineHandler((event) =>
  handleListTasks(event.req.method, (event.context as { auth?: Principal | null }).auth, process.env),
);
