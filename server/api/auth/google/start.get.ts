import { defineHandler } from 'nitro/h3';
import { handleGoogleStart } from '../../../lib/auth/handlers';

export default defineHandler((event) => handleGoogleStart(event.req, process.env));
