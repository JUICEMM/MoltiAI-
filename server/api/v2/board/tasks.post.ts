import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../../lib/auth/authorize';
import { handleCreateTask } from '../../../lib/board/tasks-handler';

// POST /api/v2/board/tasks：建立派工單（需登入＋同源）。只寫資料庫，不寄信、不呼叫 AI。
export default defineHandler((event) =>
  handleCreateTask(event.req, (event.context as { auth?: Principal | null }).auth, process.env),
);
