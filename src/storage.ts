// Browser-local data that predates V2 (Sales OS and Agent run history). It moves to the database in
// V2-M3; until then it stays in this browser. Every access is wrapped: storage can be blocked or full.
import type { WorkspaceSession } from './legacy/sales-os';
import { salesStoreKey } from './legacy/sales-os';
import type { AgentRun } from './legacy/workspace';

/** Matches the server's single workspace id (server/lib/workspace.ts). */
export const WORKSPACE_ID = 'moltiai';
export const WORKSPACE_NAME = '瞬影科技 MoltiAI';

/** Storage key used by the pre-V2 build, whose sign-in was hard-wired to one local workspace. */
const PRE_V2_WORKSPACE_ID = 'ws_moltiai_michael';
const PRE_V2_AUTH_KEYS = ['moltiai:workspace-session:v1', 'moltiai:workspace-verifiers:v1'];

export const agentRunsKey = (workspaceId: string) => `moltiai-agent-runs:${workspaceId}`;

export function workspaceSessionFor(email: string): WorkspaceSession {
  return { userId: `user:${email}`, email, workspaceId: WORKSPACE_ID, workspaceName: WORKSPACE_NAME };
}

/** One-time move of pre-V2 browser data to the V2 keys; never overwrites newer data. */
export function migratePreV2Storage(storage: Storage = window.localStorage): void {
  try {
    const moves: Array<[string, string]> = [
      [salesStoreKey(PRE_V2_WORKSPACE_ID), salesStoreKey(WORKSPACE_ID)],
      [agentRunsKey(PRE_V2_WORKSPACE_ID), agentRunsKey(WORKSPACE_ID)],
    ];
    for (const [from, to] of moves) {
      const old = storage.getItem(from);
      if (old !== null && storage.getItem(to) === null) storage.setItem(to, old);
      if (old !== null) storage.removeItem(from);
    }
    // The old local "sign-in" kept a session and hashed access codes in the browser; V2 uses the server session.
    for (const key of PRE_V2_AUTH_KEYS) storage.removeItem(key);
  } catch {
    // Storage unavailable (private mode, blocked): nothing to migrate.
  }
}

export function loadAgentRuns(workspaceId: string, storage: Storage = window.localStorage): AgentRun[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(agentRunsKey(workspaceId)) || '[]');
    return Array.isArray(parsed) ? (parsed as AgentRun[]) : [];
  } catch {
    return [];
  }
}

export function saveAgentRuns(workspaceId: string, runs: AgentRun[], storage: Storage = window.localStorage): void {
  try {
    storage.setItem(agentRunsKey(workspaceId), JSON.stringify(runs.slice(0, 50)));
  } catch {
    // Ignore quota or blocked storage; runs are a convenience history only.
  }
}
