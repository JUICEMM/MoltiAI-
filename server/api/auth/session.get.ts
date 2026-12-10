import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../lib/auth/authorize';
import { handleSession } from '../../lib/auth/handlers';

export default defineHandler((event) => handleSession((event.context as { auth?: Principal | null }).auth));
