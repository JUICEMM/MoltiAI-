import { defineHandler, getRouterParam } from 'nitro/h3';
import type { Principal } from '../../../../lib/auth/authorize';
import { handleUpdateTask } from '../../../../lib/board/tasks-handler';

// PATCH /api/v2/board/tasks/:id：更新派工單狀態等欄位（需登入＋同源）。
export default defineHandler((event) =>
  handleUpdateTask(event.req, getRouterParam(event, 'id') ?? '', (event.context as { auth?: Principal | null }).auth, process.env),
);
