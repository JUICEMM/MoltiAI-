// task_audit repository. Stores time, route, services, target, task_key and status only —
// never prompt content, emails or other personal data. Every query is scoped by workspace_id.

import type { SqlClient } from './client';

export type ActorKind = 'user' | 'machine' | 'anonymous';

export interface TaskAuditInput {
  workspaceId: string;
  route: string;
  services: readonly string[];
  target: string | null;
  taskKey: string | null;
  status: string;
  httpStatus: number | null;
  actorKind: ActorKind;
  /** Small machine-readable context (error code, limit numbers). Never user content. */
  detail?: Readonly<Record<string, string | number | boolean | null>>;
  occurredAt?: Date;
}

export interface TaskAuditRow {
  id: string;
  workspaceId: string;
  occurredAt: string;
  route: string;
  services: string[];
  target: string | null;
  taskKey: string | null;
  status: string;
  httpStatus: number | null;
  actorKind: ActorKind;
}

const clip = (value: string | null, max: number): string | null => (value === null ? null : value.slice(0, max));

export async function insertTaskAudit(client: SqlClient, input: TaskAuditInput): Promise<void> {
  await client.query(
    `INSERT INTO task_audit (workspace_id, occurred_at, route, services, target, task_key, status, http_status, actor_kind, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
    [
      input.workspaceId,
      (input.occurredAt ?? new Date()).toISOString(),
      input.route.slice(0, 200),
      [...input.services],
      clip(input.target, 64),
      clip(input.taskKey, 200),
      input.status.slice(0, 64),
      input.httpStatus,
      input.actorKind,
      JSON.stringify(input.detail ?? {}),
    ],
  );
}

export async function listRecentTaskAudit(client: SqlClient, workspaceId: string, limit = 20): Promise<TaskAuditRow[]> {
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 1, 1), 200);
  const rows = await client.query(
    `SELECT id, workspace_id, occurred_at, route, services, target, task_key, status, http_status, actor_kind
       FROM task_audit WHERE workspace_id = $1 ORDER BY occurred_at DESC, id DESC LIMIT $2`,
    [workspaceId, safeLimit],
  );
  return rows.map((r) => ({
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    occurredAt: r.occurred_at instanceof Date ? r.occurred_at.toISOString() : String(r.occurred_at),
    route: String(r.route),
    services: Array.isArray(r.services) ? r.services.map(String) : [],
    target: r.target == null ? null : String(r.target),
    taskKey: r.task_key == null ? null : String(r.task_key),
    status: String(r.status),
    httpStatus: r.http_status == null ? null : Number(r.http_status),
    actorKind: String(r.actor_kind) as ActorKind,
  }));
}
