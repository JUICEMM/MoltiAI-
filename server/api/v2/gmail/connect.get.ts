import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../../lib/auth/authorize';
import { handleGmailConnect } from '../../../lib/outreach/handler';

export default defineHandler((event) => handleGmailConnect(event.req, (event.context as { auth?: Principal | null }).auth, process.env));
