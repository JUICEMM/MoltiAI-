import { errorResponse } from './http';

/** JSON 404 for any /api/** path that has no route (never the SPA's index.html). */
export const handleApiNotFound = (): Response => errorResponse(404, 'not_found', 'No API route matches this path.');
