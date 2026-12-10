import { defineHandler } from 'nitro/h3';
import { handleLogout } from '../../lib/auth/handlers';

export default defineHandler(() => handleLogout());
