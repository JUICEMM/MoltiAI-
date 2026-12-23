// /api/v2/board/tasks：整合看板「直接交派工作」（需登入）。
// - GET  列出未刪除的派工單
// - POST 建立派工單（狀態固定從「待處理」開始）
// - PATCH /:id 更新狀態等欄位
// - DELETE /:id 軟刪除
// 只寫入本站資料庫，不會寄信、不會呼叫任何 AI、不會付款或發布。登入與同源檢查在 server/middleware/00.auth.ts。

import type { Principal } from '../auth/authorize';
import type { Env } from '../auth/config';
import { errorResponse, jsonResponse } from '../http';
import { DEFAULT_WORKSPACE_ID } from '../workspace';
import { getSqlClient, type DbAccess, type SqlClient } from '../../../services/db/client';
import {
  ensureBoardTasksTable,
  insertBoardTask,
  listBoardTasks,
  softDeleteBoardTask,
  updateBoardTask,
} from '../../../services/db/board-tasks';
import { TASK_ID_PATTERN, taipeiTaskDay, validateNewTask, validateTaskPatch, type BoardTask } from './tasks-shared';

export interface BoardTasksDeps {
  db?: DbAccess;
  now?: Date;
  random?: () => string;
}

const MAX_BODY_BYTES = 16 * 1024;

async function readJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES) return { ok: false, response: errorResponse(413, 'payload_too_large', '內容太長。') };
  const text = await request.text().catch(() => '');
  if (text.length > MAX_BODY_BYTES) return { ok: false, response: errorResponse(413, 'payload_too_large', '內容太長。') };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, response: errorResponse(400, 'invalid_json', '內容格式不正確。') };
  }
}

function dbError(error: unknown): Response {
  console.error('[board-tasks] db error:', error instanceof Error ? error.name : 'unknown');
  return errorResponse(502, 'board_tasks_db_error', '派工單資料庫讀寫失敗，請稍後再試。');
}

async function prepare(principal: Principal | null | undefined, env: Env, deps: BoardTasksDeps): Promise<{ ok: true; client: SqlClient } | { ok: false; response: Response }> {
  if (!principal || principal.kind !== 'user') return { ok: false, response: errorResponse(403, 'forbidden', '請用授權帳號登入後再操作派工單。') };
  const db = deps.db ?? getSqlClient(env);
  if (!db.ok) return { ok: false, response: errorResponse(503, 'database_not_configured', '資料庫未設定（DATABASE_URL），派工單無法讀寫。') };
  try {
    await ensureBoardTasksTable(db.client);
  } catch (error) {
    return { ok: false, response: dbError(error) };
  }
  return { ok: true, client: db.client };
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function defaultRandom(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}

export function newTaskId(now: Date, random: () => string = defaultRandom): string {
  return 'T-' + taipeiTaskDay(now) + '-' + random();
}

export async function handleListTasks(method: string, principal: Principal | null | undefined, env: Env, deps: BoardTasksDeps = {}): Promise<Response> {
  if (method !== 'GET' && method !== 'HEAD') return errorResponse(405, 'method_not_allowed', '只接受 GET 或 POST。', { allow: 'GET, POST' });
  const ready = await prepare(principal, env, deps);
  if (!ready.ok) return ready.response;
  try {
    const tasks = await listBoardTasks(ready.client, DEFAULT_WORKSPACE_ID);
    return jsonResponse(200, { ok: true, data: { tasks } });
  } catch (error) {
    return dbError(error);
  }
}

export async function handleCreateTask(request: Request, principal: Principal | null | undefined, env: Env, deps: BoardTasksDeps = {}): Promise<Response> {
  if (request.method !== 'POST') return errorResponse(405, 'method_not_allowed', '只接受 GET 或 POST。', { allow: 'GET, POST' });
  const ready = await prepare(principal, env, deps);
  if (!ready.ok) return ready.response;
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const v = validateNewTask(body.value);
  if (!v.ok) return errorResponse(400, 'invalid_task', v.message);
  const now = deps.now ?? new Date();
  for (let attempt = 0; attempt < 3; attempt++) {
    const id = newTaskId(now, deps.random);
    try {
      const task: BoardTask = await insertBoardTask(ready.client, DEFAULT_WORKSPACE_ID, id, v.value);
      return jsonResponse(201, { ok: true, data: { task } });
    } catch (error) {
      const dup = error instanceof Error && /duplicate key|unique/i.test(error.message);
      if (!dup || attempt === 2) return dbError(error);
    }
  }
  return dbError(new Error('unreachable'));
}

export async function handleUpdateTask(request: Request, id: string, principal: Principal | null | undefined, env: Env, deps: BoardTasksDeps = {}): Promise<Response> {
  if (request.method !== 'PATCH') return errorResponse(405, 'method_not_allowed', '只接受 PATCH 或 DELETE。', { allow: 'PATCH, DELETE' });
  if (!TASK_ID_PATTERN.test(id)) return errorResponse(404, 'task_not_found', '找不到這張派工單。');
  const ready = await prepare(principal, env, deps);
  if (!ready.ok) return ready.response;
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const v = validateTaskPatch(body.value);
  if (!v.ok) return errorResponse(400, 'invalid_task', v.message);
  try {
    const task = await updateBoardTask(ready.client, DEFAULT_WORKSPACE_ID, id, v.value);
    if (!task) return errorResponse(404, 'task_not_found', '找不到這張派工單。');
    return jsonResponse(200, { ok: true, data: { task } });
  } catch (error) {
    return dbError(error);
  }
}

export async function handleDeleteTask(method: string, id: string, principal: Principal | null | undefined, env: Env, deps: BoardTasksDeps = {}): Promise<Response> {
  if (method !== 'DELETE') return errorResponse(405, 'method_not_allowed', '只接受 PATCH 或 DELETE。', { allow: 'PATCH, DELETE' });
  if (!TASK_ID_PATTERN.test(id)) return errorResponse(404, 'task_not_found', '找不到這張派工單。');
  const ready = await prepare(principal, env, deps);
  if (!ready.ok) return ready.response;
  try {
    const deleted = await softDeleteBoardTask(ready.client, DEFAULT_WORKSPACE_ID, id);
    if (!deleted) return errorResponse(404, 'task_not_found', '找不到這張派工單。');
    return jsonResponse(200, { ok: true, data: { id, deleted: true } });
  } catch (error) {
    return dbError(error);
  }
}
