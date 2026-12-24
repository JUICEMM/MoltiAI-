import { defineHandler, getRouterParam } from 'nitro/h3';
import type { Principal } from '../../../../lib/auth/authorize';
import { handleDeepSeekSpeak } from '../../../../lib/meetings/deepseek';

// POST /api/v2/meetings/:id/deepseek：讓站內 DeepSeek 讀會議並發言（需登入＋同源）。
export default defineHandler((event) =>
  handleDeepSeekSpeak(event.req, getRouterParam(event, 'id') ?? '', (event.context as { auth?: Principal | null }).auth, process.env),
);
