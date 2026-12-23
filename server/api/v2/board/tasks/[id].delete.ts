import { defineHandler, getRouterParam } from 'nitro/h3';
import type { Principal } from '../../../../lib/auth/authorize';
import { handleDeleteTask } from '../../../../lib/board/tasks-handler';

// DELETE /api/v2/board/tasks/:id：軟刪除派工單（需登入＋同源）。
export default defineHandler((event) =>
  handleDeleteTask(event.req.method, getRouterParam(event, 'id') ?? '', (event.context as { auth?: Principal | null }).auth, process.env),
);
