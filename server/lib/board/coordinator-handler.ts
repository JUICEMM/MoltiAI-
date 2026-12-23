// GET/PUT /api/v2/board/coordinator：看板「協調中心主持人」（需登入；寫入需同源，由 server/middleware/00.auth.ts 檢查）。
// 只存一個 AI 代號，不存任何個人資料。

import type { Principal } from '../auth/authorize';
import type { Env } from '../auth/config';
import { errorResponse, jsonResponse } from '../http';
import { DEFAULT_WORKSPACE_ID } from '../workspace';
import { getSqlClient, type DbAccess } from '../../../services/db/client';
import { ensureBoardSettingsTable, getBoardSetting, setBoardSetting } from '../../../services/db/board-settings';
import { isCoordinatorId, normalizeAiId } from '../../../src/board/tasks';

export const COORDINATOR_KEY = 'coordinator';

export interface CoordinatorDeps { db?: DbAccess }

async function client(principal: Principal | null | undefined, env: Env, deps: CoordinatorDeps) {
  if (!principal || principal.kind !== 'user') return { ok: false as const, response: errorResponse(403, 'forbidden', '請用授權帳號登入後再操作。') };
  const db = deps.db ?? getSqlClient(env);
  if (!db.ok) return { ok: false as const, response: errorResponse(503, 'database_not_configured', '資料庫未設定（DATABASE_URL），無法讀寫協調中心主持人。') };
  try {
    await ensureBoardSettingsTable(db.client);
  } catch (error) {
    return { ok: false as const, response: dbError(error) };
  }
  return { ok: true as const, client: db.client };
}

function dbError(error: unknown): Response {
  console.error('[coordinator] db error:', error instanceof Error ? error.name : 'unknown');
  return errorResponse(502, 'coordinator_db_error', '協調中心主持人設定讀寫失敗，請稍後再試。');
}

export async function handleGetCoordinator(method: string, principal: Principal | null | undefined, env: Env, deps: CoordinatorDeps = {}): Promise<Response> {
  if (method !== 'GET' && method !== 'HEAD') return errorResponse(405, 'method_not_allowed', '只接受 GET 或 PUT。', { allow: 'GET, PUT' });
  const c = await client(principal, env, deps);
  if (!c.ok) return c.response;
  try {
    const row = await getBoardSetting(c.client, DEFAULT_WORKSPACE_ID, COORDINATOR_KEY);
    // 舊資料若存成 'tanji'（早期的探吉代號），讀回時視為 'muse'（Muse = 探吉）。
    const stored = row ? normalizeAiId(row.value) : null;
    const coordinator = isCoordinatorId(stored) ? stored : null;
    return jsonResponse(200, { ok: true, data: { coordinator, updatedAt: row?.updatedAt ?? null } });
  } catch (error) {
    return dbError(error);
  }
}

export async function handleSetCoordinator(request: Request, principal: Principal | null | undefined, env: Env, deps: CoordinatorDeps = {}): Promise<Response> {
  if (request.method !== 'PUT') return errorResponse(405, 'method_not_allowed', '只接受 GET 或 PUT。', { allow: 'GET, PUT' });
  const c = await client(principal, env, deps);
  if (!c.ok) return c.response;
  const text = await request.text().catch(() => '');
  if (text.length > 1024) return errorResponse(413, 'payload_too_large', '內容太長。');
  let body: unknown;
  try { body = JSON.parse(text); } catch { return errorResponse(400, 'invalid_json', '內容格式不正確。'); }
  const value = body && typeof body === 'object' ? (body as { coordinator?: unknown }).coordinator : undefined;
  const coordinator = normalizeAiId(value);
  if (!isCoordinatorId(coordinator)) return errorResponse(400, 'invalid_coordinator', '請選擇清單中的 AI 當協調中心主持人。');
  try {
    const saved = await setBoardSetting(c.client, DEFAULT_WORKSPACE_ID, COORDINATOR_KEY, coordinator);
    return jsonResponse(200, { ok: true, data: { coordinator, updatedAt: saved.updatedAt } });
  } catch (error) {
    return dbError(error);
  }
}
