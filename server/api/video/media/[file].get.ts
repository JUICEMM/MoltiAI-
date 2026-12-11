import { defineHandler, getRouterParam } from 'nitro/h3';
import { handleVideoMedia } from '../../../lib/video-render';

// GET /api/video/media/:file — streams a rendered MP4 from the worker (authenticated; Range forwarded).
export default defineHandler((event) => handleVideoMedia(getRouterParam(event, 'file') ?? '', event.req, process.env));
