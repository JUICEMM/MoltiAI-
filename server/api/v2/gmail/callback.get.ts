import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../../lib/auth/authorize';
import { handleGmailCallback } from '../../../lib/outreach/handler';

export default defineHandler((event) => handleGmailCallback(event.req, (event.context as { auth?: Principal | null }).auth, process.env));
