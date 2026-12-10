import { defineHandler } from 'nitro/h3';
import { handleGoogleCallback } from '../../../lib/auth/handlers';

export default defineHandler((event) => handleGoogleCallback(event.req, process.env));
