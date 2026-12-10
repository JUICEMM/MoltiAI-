// Workspace resolution. The workspace is always derived on the server from the authenticated principal,
// never from a client-supplied value. V2-M0 has a single allowlisted owner workspace; membership-based
// resolution (one principal → many workspaces) arrives with the Postgres membership tables.

import type { Principal } from './auth/authorize';

export const DEFAULT_WORKSPACE_ID = 'moltiai';

export function workspaceIdFor(principal: Principal | null | undefined): string | null {
  return principal ? DEFAULT_WORKSPACE_ID : null;
}
