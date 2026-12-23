// board_tasks repository（整合看板「直接交派工作」）。每個查詢都以 workspace_id 限定；刪除採軟刪除。
// ensureBoardTasksTable 只做 CREATE TABLE/INDEX IF NOT EXISTS，不刪除或修改既有資料表。

import type { SqlClient } from './client';
import { normalizeAiId, type BoardTask, type BoardTaskInput, type BoardTaskPatch, type TaskAssignee, type TaskPriority, type TaskStatus } from '../../src/board/tasks';

export const BOARD_TASKS_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS board_tasks (
  id text PRIMARY KEY CHECK (char_length(id) BETWEEN 4 AND 40),
  workspace_id text NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  assignee text NOT NULL CHECK (assignee IN ('grok', 'chatgpt', 'claude', 'gemini', 'muse', 'copilot', 'deepseek')),
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
  due_date date,
  requires_approval boolean NOT NULL DEFAULT true,
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'review', 'done')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
)`,
  'CREATE INDEX IF NOT EXISTS board_tasks_workspace_updated_idx ON board_tasks (workspace_id, updated_at DESC)',
];

const ensured = new WeakSet<SqlClient>();

export async function ensureBoardTasksTable(client: SqlClient): Promise<void> {
  if (ensured.has(client)) return;
  for (const statement of BOARD_TASKS_DDL) await client.query(statement);
  ensured.add(client);
}

const COLUMNS = 'id, title, assignee, priority, due_date, requires_approval, description, status, created_at, updated_at';

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

/** date 欄位：Neon 可能回傳 Date（UTC 午夜）或字串。 */
const day = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};

type Row = Record<string, unknown>;

const toTask = (r: Row): BoardTask => ({
  id: String(r.id),
  title: String(r.title),
  assignee: String(normalizeAiId(r.assignee)) as TaskAssignee,
  priority: String(r.priority) as TaskPriority,
  dueDate: day(r.due_date),
  requiresApproval: r.requires_approval === true || r.requires_approval === 't' || r.requires_approval === 'true',
  description: r.description == null ? '' : String(r.description),
  status: String(r.status) as TaskStatus,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export async function listBoardTasks(client: SqlClient, workspaceId: string, limit = 500): Promise<BoardTask[]> {
  const rows = await client.query(
    `SELECT ${COLUMNS} FROM board_tasks WHERE workspace_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT $2`,
    [workspaceId, limit],
  );
  return rows.map(toTask);
}

/** 未完成（未刪除且狀態不是「已完成」）的派工單件數。 */
export async function countOpenBoardTasks(client: SqlClient, workspaceId: string): Promise<number> {
  const rows = await client.query("SELECT count(*)::int AS total FROM board_tasks WHERE workspace_id = $1 AND deleted_at IS NULL AND status <> 'done'", [workspaceId]);
  return Number(rows[0].total);
}

export async function listOpenBoardTasks(client: SqlClient, workspaceId: string, limit = 100): Promise<BoardTask[]> {
  const rows = await client.query(
    `SELECT ${COLUMNS} FROM board_tasks WHERE workspace_id = $1 AND deleted_at IS NULL AND status <> 'done' ORDER BY created_at DESC, id DESC LIMIT $2`,
    [workspaceId, limit],
  );
  return rows.map(toTask);
}

export async function insertBoardTask(client: SqlClient, workspaceId: string, id: string, input: BoardTaskInput): Promise<BoardTask> {
  const rows = await client.query(
    `INSERT INTO board_tasks (id, workspace_id, title, assignee, priority, due_date, requires_approval, description, status)
     VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, 'todo') RETURNING ${COLUMNS}`,
    [id, workspaceId, input.title, input.assignee, input.priority, input.dueDate, input.requiresApproval, input.description],
  );
  return toTask(rows[0]);
}

export async function updateBoardTask(client: SqlClient, workspaceId: string, id: string, patch: BoardTaskPatch): Promise<BoardTask | null> {
  const rows = await client.query(
    `UPDATE board_tasks SET
       status = COALESCE($3, status),
       priority = COALESCE($4, priority),
       assignee = COALESCE($5, assignee),
       due_date = CASE WHEN $6::boolean THEN $7::date ELSE due_date END,
       requires_approval = COALESCE($8::boolean, requires_approval),
       updated_at = now()
     WHERE workspace_id = $1 AND id = $2 AND deleted_at IS NULL
     RETURNING ${COLUMNS}`,
    [
      workspaceId,
      id,
      patch.status ?? null,
      patch.priority ?? null,
      patch.assignee ?? null,
      patch.dueDate !== undefined,
      patch.dueDate ?? null,
      patch.requiresApproval ?? null,
    ],
  );
  return rows[0] ? toTask(rows[0]) : null;
}

export async function softDeleteBoardTask(client: SqlClient, workspaceId: string, id: string): Promise<boolean> {
  const rows = await client.query(
    'UPDATE board_tasks SET deleted_at = now(), updated_at = now() WHERE workspace_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id',
    [workspaceId, id],
  );
  return rows.length > 0;
}
