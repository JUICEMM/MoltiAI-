// Catch-all for unknown /api/** paths. Without it the SPA fallback answered 200 + index.html for a
// mistyped API path once signed in. Auth still runs first (server/middleware/00.auth.ts), so signed-out
// callers get 401 and never learn which API paths exist.
import { defineHandler } from 'nitro/h3';
import { handleApiNotFound } from '../lib/api-not-found';

export default defineHandler(() => handleApiNotFound());
