import { defineHandler } from 'nitro/h3';
import type { Principal } from '../../lib/auth/authorize';
import { handleLogout } from '../../lib/auth/handlers';
import { signOutPrincipal } from '../../lib/auth/revocation';

export default defineHandler(async (event) =>
  handleLogout(await signOutPrincipal((event.context as { auth?: Principal | null }).auth, process.env)),
);
