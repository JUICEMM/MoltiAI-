// /api/v2/meetings/*：會議室頁面用的 API（需 Google 登入；寫入需同源，由 server/middleware/00.auth.ts 檢查）。
// 老闆點名已設定的 Webhook AI 時，會在伺服器端叫醒對方；直接 API 的 AI 由 /respond 寫入回覆。不會寄信。

import type { Principal } from '../auth/authorize';
import type { Env } from '../auth/config';
import { errorResponse, jsonResponse } from '../http';
import type { SqlClient } from '../../../services/db/client';
import { closeMeeting, getMeeting, getMessage, insertMessage, markRead, setDecisionResolved } from '../../../services/db/meetings';
import { MEETING_ID_PATTERN, MESSAGE_ID_PATTERN, memberById, validateConclusion, validateDecisionReply, validateMessage, validateNewMeeting, validateSeq } from '../../../src/meeting/model';
import { collectPendingMentions, dispatchConfiguredWebhooks } from './mentions';
import { createMeeting, DB_ERROR, loadRoom, logDbError, readyDb, WORKSPACE, type MeetingDeps } from './store';

type Auth = Principal | null | undefined;

const MAX_BODY_CHARS = 32 * 1024;
const notFound = () => errorResponse(404, 'meeting_not_found', '找不到這場會議。');

/** 檢查登入與方法、讀取內容、準備資料庫，再執行動作；資料庫錯誤統一處理且不外洩細節。 */
async function run(
  request: Request,
  method: string,
  auth: Auth,
  env: Env,
  deps: MeetingDeps,
  action: (client: SqlClient, body: unknown) => Promise<Response>,
): Promise<Response> {
  if (!auth) return errorResponse(401, 'unauthenticated', '請先登入。');
  if (auth.kind !== 'user') return errorResponse(403, 'forbidden', '請用授權帳號登入後再使用會議室。');
  const actual = request.method === 'HEAD' ? 'GET' : request.method;
  if (actual !== method) return errorResponse(405, 'method_not_allowed', '不支援這個操作。', { allow: method });
  let body: unknown = null;
  if (method !== 'GET') {
    const text = await request.text().catch(() => '');
    if (text.length > MAX_BODY_CHARS) return errorResponse(413, 'payload_too_large', '內容太長。');
    try { body = JSON.parse(text); } catch { return errorResponse(400, 'invalid_json', '內容格式不正確。'); }
  }
  const db = await readyDb(env, deps);
  if (!db.ok) return errorResponse(db.status, db.code, db.message);
  try {
    return await action(db.client, body);
  } catch (error) {
    logDbError(error);
    return errorResponse(DB_ERROR.status, DB_ERROR.code, DB_ERROR.message);
  }
}

/** 寫入沒有成功時，分辨是會議不存在還是已經關閉。 */
async function missingOrClosed(client: SqlClient, id: string): Promise<Response> {
  return (await getMeeting(client, WORKSPACE, id)) ? errorResponse(409, 'meeting_closed', '這場會議已經關閉。') : notFound();
}

export const handleGetRoom = (request: Request, auth: Auth, env: Env, deps: MeetingDeps = {}) =>
  run(request, 'GET', auth, env, deps, async (client) => {
    const id = new URL(request.url).searchParams.get('meeting');
    if (id && !MEETING_ID_PATTERN.test(id)) return notFound();
    const data = await loadRoom(client, id || null, deps, env);
    return data ? jsonResponse(200, { ok: true, data }, {
      pragma: 'no-cache',
      expires: '0',
      'cdn-cache-control': 'no-store',
      'vercel-cdn-cache-control': 'no-store',
    }) : notFound();
  });

export const handleCreateMeeting = (request: Request, auth: Auth, env: Env, deps: MeetingDeps = {}) =>
  run(request, 'POST', auth, env, deps, async (client, body) => {
    const v = validateNewMeeting(body);
    if (!v.ok) return errorResponse(400, 'invalid_meeting', v.message);
    return jsonResponse(201, { ok: true, data: { meeting: await createMeeting(client, v.value, 'boss', deps) } });
  });

/** senderId 未給時是老闆本人；給 AI 代號時是老闆代貼該 AI 的回覆，角色欄會註明「老闆代貼」。 */
export const handlePostMessage = (request: Request, id: string, auth: Auth, env: Env, deps: MeetingDeps = {}) =>
  run(request, 'POST', auth, env, deps, async (client, body) => {
    if (!MEETING_ID_PATTERN.test(id)) return notFound();
    const v = validateMessage(body);
    if (!v.ok) return errorResponse(400, 'invalid_message', v.message);
    const member = memberById((body as { senderId?: unknown }).senderId ?? 'boss');
    if (!member) return errorResponse(400, 'invalid_member', '請選擇會議室裡的成員。');
    const roleLabel = member.id === 'boss' ? member.role : member.role + '｜老闆代貼';
    const message = await insertMessage(client, WORKSPACE, id, { senderId: member.id, senderName: member.name, roleLabel, ...v.value });
    if (!message) return missingOrClosed(client, id);
    const pendingMentions = collectPendingMentions(member.id, v.value.content, env);
    const meeting = await getMeeting(client, WORKSPACE, id);
    if (meeting) {
      try { await dispatchConfiguredWebhooks(client, meeting, message, pendingMentions, env, deps); }
      catch (error) { console.error('[meetings] webhook dispatch failed:', error instanceof Error ? error.name : 'unknown'); }
    }
    return jsonResponse(201, { ok: true, data: { message, pendingMentions } });
  });

/** 網頁只能替登入的老闆標已讀；AI 的已讀由它自己經 MCP 或發言更新。 */
export const handleMarkRead = (request: Request, id: string, auth: Auth, env: Env, deps: MeetingDeps = {}) =>
  run(request, 'POST', auth, env, deps, async (client, body) => {
    if (!MEETING_ID_PATTERN.test(id)) return notFound();
    const v = validateSeq((body as { seq?: unknown } | null)?.seq);
    if (!v.ok) return errorResponse(400, 'invalid_seq', v.message);
    const receipt = await markRead(client, WORKSPACE, id, 'boss', v.value);
    return receipt ? jsonResponse(200, { ok: true, data: { receipt } }) : notFound();
  });

export const handleCloseMeeting = (request: Request, id: string, auth: Auth, env: Env, deps: MeetingDeps = {}) =>
  run(request, 'POST', auth, env, deps, async (client, body) => {
    if (!MEETING_ID_PATTERN.test(id)) return notFound();
    const v = validateConclusion(body);
    if (!v.ok) return errorResponse(400, 'conclusion_required', v.message);
    const meeting = await closeMeeting(client, WORKSPACE, id, v.value, 'boss');
    return meeting ? jsonResponse(200, { ok: true, data: { meeting } }) : missingOrClosed(client, id);
  });

/** 老闆拍板。會議關閉後仍可拍板，待拍板事項不會因為散會而卡住。 */
export const handleResolveDecision = (request: Request, id: string, msgId: string, auth: Auth, env: Env, deps: MeetingDeps = {}) =>
  run(request, 'PATCH', auth, env, deps, async (client, body) => {
    const missing = () => errorResponse(404, 'decision_not_found', '找不到這則待拍板發言。');
    if (!MEETING_ID_PATTERN.test(id) || !MESSAGE_ID_PATTERN.test(msgId)) return missing();
    const resolved = (body as { decisionResolved?: unknown } | null)?.decisionResolved;
    if (typeof resolved !== 'boolean') return errorResponse(400, 'invalid_decision', '「是否已拍板」只能是是或否。');
    const message = await setDecisionResolved(client, WORKSPACE, id, msgId, resolved);
    return message ? jsonResponse(200, { ok: true, data: { message } }) : missing();
  });

/**
 * 老闆針對單一待拍板事項送出回覆：以老闆身分寫入「回覆 #N（名稱）：…」，並把該則標成已拍板。
 * 會議關閉後仍可回覆，避免待拍板事項卡住。不新增資料表欄位。
 */
export const handleReplyToDecision = (request: Request, id: string, msgId: string, auth: Auth, env: Env, deps: MeetingDeps = {}) =>
  run(request, 'POST', auth, env, deps, async (client, body) => {
    const missing = () => errorResponse(404, 'decision_not_found', '找不到這則待拍板發言。');
    if (!MEETING_ID_PATTERN.test(id) || !MESSAGE_ID_PATTERN.test(msgId)) return missing();
    const target = await getMessage(client, WORKSPACE, id, msgId);
    if (!target || !target.needsDecision) return missing();
    if (target.decisionResolved) return errorResponse(409, 'decision_resolved', '這則待拍板事項已經處理過了。');
    const v = validateDecisionReply(body, target.seq, target.senderName);
    if (!v.ok) return errorResponse(400, 'invalid_reply', v.message);
    const boss = memberById('boss');
    if (!boss) return errorResponse(500, 'boss_member_missing', '會議室找不到老闆身分。');
    const reply = await insertMessage(client, WORKSPACE, id, {
      senderId: boss.id, senderName: boss.name, roleLabel: boss.role, content: v.value, needsDecision: false,
    }, { allowClosed: true });
    if (!reply) return (await getMeeting(client, WORKSPACE, id)) ? errorResponse(409, 'meeting_closed', '這場會議目前無法寫入回覆。') : notFound();
    const decision = await setDecisionResolved(client, WORKSPACE, id, msgId, true);
    const pendingMentions = collectPendingMentions(boss.id, v.value, env);
    const meeting = await getMeeting(client, WORKSPACE, id);
    if (meeting?.status === 'open') {
      try { await dispatchConfiguredWebhooks(client, meeting, reply, pendingMentions, env, deps); }
      catch (error) { console.error('[meetings] webhook dispatch failed:', error instanceof Error ? error.name : 'unknown'); }
    }
    return jsonResponse(201, { ok: true, data: { message: reply, decision: decision ?? { ...target, decisionResolved: true }, pendingMentions } });
  });
