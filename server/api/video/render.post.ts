import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../lib/auth/authorize';
import { handleVideoRender } from '../../lib/video-render';

// POST /api/video/render — authenticated proxy to the Render worker (adds WORKER_SHARED_SECRET server-side).
export default defineHandler((event) =>
  handleVideoRender(event.req, (event.context as { auth?: Principal | null }).auth, process.env),
);
