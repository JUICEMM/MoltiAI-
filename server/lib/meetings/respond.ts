// POST /api/v2/meetings/:id/respond：老闆點名或一鍵請某一位 AI 即時回覆。
// 直接 API 的 AI 會寫入該 AI 自己的發言；Webhook AI 只負責叫醒對方。未設定時回 503，不假裝成功。

import type { Principal } from '../auth/authorize';
import type { Env } from '../auth/config';
import { errorResponse, jsonResponse } from '../http';
import { workspaceIdFor } from '../workspace';
import { getSqlClient, type DbAccess, type SqlClient } from '../../../services/db/client';
import { checkBudget, recordOutcome, type BudgetRequest } from '../../../services/budget/guard';
import type { ServiceId } from '../../../services/budget/limits';
import { claimAiReply, finishAiReply, getMeeting, getMessage, insertMessage, listMessages, releaseAiReplyClaim } from '../../../services/db/meetings';
import {
  hasUnansweredMention, MEETING_ID_PATTERN, MESSAGE_ID_PATTERN, MESSAGE_PAGE_SIZE, memberById,
  MUSE_LOCAL_DAEMON_HINT, MUSE_LOCAL_DAEMON_MENTION, withCopilotProxyPrefix,
  type MeetingAiId, type MeetingMessage, type MeetingRoomData,
} from '../../../src/meeting/model';
import {
  buildMeetingUserPrompt, dispatchMeetingWebhook, generateApiReply, meetingSystemPrompt,
  manualMentionEvent, mentionEvent, ProviderError, WEBHOOK_TIMEOUT_MS,
} from './providers';
import { aiReadiness, isCopilotOpenAiProxy, isMeetingAiId, unconfiguredMessage } from './registry';
import { DB_ERROR, loadRoom, logDbError, readyDb, WORKSPACE, type MeetingDeps } from './store';

type Auth = Principal | null | undefined;

const MAX_BODY_CHARS = 32 * 1024;
const ROUTE = 'POST /api/v2/meetings/:id/respond';
const RECENT_MESSAGES = 20;
const notFound = () => errorResponse(404, 'meeting_not_found', '找不到這場會議。');

export interface RespondDeps extends MeetingDeps {
  fetchImpl?: typeof fetch;
  budgetDb?: DbAccess;
}

const BUDGET_SERVICE: Partial<Record<MeetingAiId, ServiceId>> = {
  deepseek: 'deepseek',
  chatgpt: 'openai',
  gemini: 'gemini',
  claude: 'anthropic',
  muse: 'muse',
  copilot: 'copilot-service',
};

async function readBody(request: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  const text = await request.text().catch(() => '');
  if (text.length > MAX_BODY_CHARS) return { ok: false, response: errorResponse(413, 'payload_too_large', '內容太長。') };
  if (!text.trim()) return { ok: true, body: {} };
  try { return { ok: true, body: JSON.parse(text) as unknown }; }
  catch { return { ok: false, response: errorResponse(400, 'invalid_json', '內容格式不正確。') }; }
}

function alreadyStatus(status: string): 'already_replied' | 'already_dispatched' {
  return status === 'replied' ? 'already_replied' : 'already_dispatched';
}

export async function handleAiRespond(
  request: Request,
  id: string,
  auth: Auth,
  env: Env,
  deps: RespondDeps = {},
): Promise<Response> {
  if (!auth) return errorResponse(401, 'unauthenticated', '請先登入。');
  if (auth.kind !== 'user') return errorResponse(403, 'forbidden', '請用授權帳號登入後再使用會議室。');
  const actual = request.method === 'HEAD' ? 'GET' : request.method;
  if (actual !== 'POST') return errorResponse(405, 'method_not_allowed', '不支援這個操作。', { allow: 'POST' });
  const parsed = await readBody(request);
  if (!parsed.ok) return parsed.response;
  if (!MEETING_ID_PATTERN.test(id)) return notFound();

  const body = parsed.body && typeof parsed.body === 'object' && !Array.isArray(parsed.body) ? parsed.body as { aiId?: unknown; triggerMessageId?: unknown } : {};
  if (!isMeetingAiId(body.aiId)) return errorResponse(400, 'invalid_ai', '請指定會議室裡的 AI。');
  const triggerMessageId = body.triggerMessageId === undefined || body.triggerMessageId === null || body.triggerMessageId === ''
    ? null
    : (typeof body.triggerMessageId === 'string' || typeof body.triggerMessageId === 'number' ? String(body.triggerMessageId) : '');
  if (triggerMessageId !== null && !MESSAGE_ID_PATTERN.test(triggerMessageId)) return errorResponse(400, 'invalid_message', '觸發發言編號不正確。');

  const db = await readyDb(env, deps);
  if (!db.ok) return errorResponse(db.status, db.code, db.message);

  try {
    return await respond(db.client, id, body.aiId, triggerMessageId, auth, env, deps);
  } catch (error) {
    logDbError(error);
    return errorResponse(DB_ERROR.status, DB_ERROR.code, DB_ERROR.message);
  }
}

async function respond(
  client: SqlClient,
  id: string,
  aiId: MeetingAiId,
  triggerMessageId: string | null,
  auth: Principal,
  env: Env,
  deps: RespondDeps,
): Promise<Response> {
  const meeting = await getMeeting(client, WORKSPACE, id);
  if (!meeting) return notFound();
  if (meeting.status !== 'open') return errorResponse(409, 'meeting_closed', '這場會議已經關閉。');

  const readiness = aiReadiness(env, aiId);
  if (!readiness.configured) {
    return jsonResponse(503, { ok: false, error: { code: 'ai_not_configured', message: unconfiguredMessage(aiId), aiId } });
  }

  let trigger: MeetingMessage | null = null;
  if (triggerMessageId) {
    trigger = await getMessage(client, WORKSPACE, id, triggerMessageId);
    if (!trigger) return errorResponse(404, 'message_not_found', '找不到這則觸發發言。');
    const claim = await claimAiReply(client, WORKSPACE, id, triggerMessageId, aiId, deps.now ?? new Date());
    if (!claim.claimed) {
      return jsonResponse(200, { ok: true, data: { status: alreadyStatus(claim.existing.status), aiId, triggerMessageId } });
    }
  }

  const release = async () => {
    if (triggerMessageId) await releaseAiReplyClaim(client, WORKSPACE, id, triggerMessageId, aiId);
  };

  try {
    if (readiness.mode === 'webhook') {
      const now = deps.now ?? new Date();
      const payload = trigger ? mentionEvent(meeting, trigger, now) : manualMentionEvent(meeting, now);
      const result = await dispatchMeetingWebhook(env, aiId, payload, deps.fetchImpl ?? fetch, WEBHOOK_TIMEOUT_MS, now);
      if (!result.ok) {
        await release();
        return errorResponse(502, 'ai_unavailable', (memberById(aiId)?.shortName ?? aiId) + ' 沒有完成這次叫醒，請稍後再試。');
      }
      if (trigger) await finishAiReply(client, WORKSPACE, id, trigger.id, aiId, 'dispatched', null);
      return jsonResponse(202, { ok: true, data: { status: 'dispatched', aiId } });
    }

    if (readiness.mode === 'local_daemon') {
      return await respondMuseLocalDaemon(client, meeting.id, trigger, triggerMessageId, env, deps, release);
    }

    return await replyWithApi(client, meeting.id, aiId, trigger, triggerMessageId, auth, env, deps, release);
  } catch (error) {
    await release();
    throw error;
  }
}

/** 探吉本機監聽：不呼叫外部 API，只留下點名並請前端輪詢等它自己寫回覆。 */
async function respondMuseLocalDaemon(
  client: SqlClient,
  meetingId: string,
  trigger: MeetingMessage | null,
  triggerMessageId: string | null,
  env: Env,
  deps: RespondDeps,
  release: () => Promise<void>,
): Promise<Response> {
  const meeting = await getMeeting(client, WORKSPACE, meetingId);
  if (!meeting) {
    await release();
    return notFound();
  }
  if (!trigger) {
    const recent = await listMessages(client, WORKSPACE, meetingId, MESSAGE_PAGE_SIZE);
    if (!hasUnansweredMention(recent, 'muse')) {
      const boss = memberById('boss');
      if (!boss) {
        await release();
        return errorResponse(500, 'boss_member_missing', '會議室找不到老闆身分。');
      }
      const posted = await insertMessage(client, WORKSPACE, meetingId, {
        senderId: boss.id, senderName: boss.name, roleLabel: boss.role, content: MUSE_LOCAL_DAEMON_MENTION, needsDecision: false,
      });
      if (!posted) {
        await release();
        return (await getMeeting(client, WORKSPACE, meetingId)) ? errorResponse(409, 'meeting_closed', '這場會議已經關閉。') : notFound();
      }
    }
  } else if (triggerMessageId) {
    await finishAiReply(client, WORKSPACE, meetingId, triggerMessageId, 'muse', 'dispatched', null);
  }
  const room: MeetingRoomData | null = await loadRoom(client, meetingId, deps, env);
  return jsonResponse(202, {
    ok: true,
    data: { status: 'dispatched', aiId: 'muse', mode: 'local_daemon', message: MUSE_LOCAL_DAEMON_HINT, room },
  });
}

async function replyWithApi(
  client: SqlClient,
  meetingId: string,
  aiId: MeetingAiId,
  trigger: MeetingMessage | null,
  triggerMessageId: string | null,
  auth: Principal,
  env: Env,
  deps: RespondDeps,
  release: () => Promise<void>,
): Promise<Response> {
  const meeting = await getMeeting(client, WORKSPACE, meetingId);
  if (!meeting) {
    await release();
    return notFound();
  }

  const budgetService = aiId === 'copilot' && isCopilotOpenAiProxy(env) ? 'openai' : BUDGET_SERVICE[aiId];
  const workspaceId = workspaceIdFor(auth);
  if (!workspaceId) {
    await release();
    return errorResponse(401, 'unauthenticated', '請先登入。');
  }

  let finishBudget: ((status: number, code?: string) => Promise<void>) | null = null;
  if (budgetService) {
    const budgetDb = deps.budgetDb ?? getSqlClient(env);
    const budgetReq: BudgetRequest = {
      workspaceId, route: ROUTE, services: [budgetService], target: aiId, taskKey: meetingId, actorKind: 'user',
    };
    const decision = await checkBudget(budgetDb, env, budgetReq, deps.now ?? new Date());
    if (!decision.ok) {
      await release();
      return errorResponse(decision.status, decision.code, decision.message);
    }
    finishBudget = async (status, code) => {
      await recordOutcome(decision.client, budgetReq, {
        status: status >= 200 && status < 300 ? 'succeeded' : 'failed',
        httpStatus: status,
        detail: code ? { error: code } : {},
      }, deps.now ?? new Date());
    };
  }

  const shortName = memberById(aiId)?.shortName ?? aiId;
  try {
    const all = await listMessages(client, WORKSPACE, meetingId, RECENT_MESSAGES);
    const omittedOlder = Math.max(0, meeting.messageCount - all.length);
    const prompt = buildMeetingUserPrompt(meeting, all, aiId, trigger, omittedOlder);
    const event = trigger ? mentionEvent(meeting, trigger, deps.now ?? new Date()) : undefined;
    let parsed;
    try {
      parsed = await generateApiReply(env, aiId, meetingSystemPrompt(env, aiId), prompt, deps.fetchImpl ?? fetch, event);
    } catch (error) {
      const configured = error instanceof ProviderError ? error.configured : true;
      console.error('[meetings] ' + aiId + ' respond failed:', error instanceof Error ? error.name : 'unknown');
      const status = configured ? 502 : 503;
      const code = configured ? 'ai_unavailable' : 'ai_not_configured';
      const message = configured ? shortName + ' 沒有完成這次回覆，請稍後再試。' : unconfiguredMessage(aiId);
      await finishBudget?.(status, code);
      await release();
      return configured ? errorResponse(status, code, message) : jsonResponse(503, { ok: false, error: { code, message, aiId } });
    }

    if (!parsed.content) {
      // Copilot 服務若回 202，代表對方稍後自己進場，不當成失敗。
      if (aiId === 'copilot') {
        if (triggerMessageId) await finishAiReply(client, WORKSPACE, meetingId, triggerMessageId, aiId, 'dispatched', null);
        await finishBudget?.(202);
        return jsonResponse(202, { ok: true, data: { status: 'dispatched', aiId } });
      }
      await finishBudget?.(502, 'ai_empty');
      await release();
      return errorResponse(502, 'ai_empty', shortName + ' 沒有回傳可寫入的發言。');
    }

    const member = memberById(aiId);
    if (!member) {
      await finishBudget?.(500, 'ai_member_missing');
      await release();
      return errorResponse(500, 'ai_member_missing', '會議室找不到這位 AI 成員。');
    }
    const proxied = aiId === 'copilot' && isCopilotOpenAiProxy(env);
    const content = proxied ? withCopilotProxyPrefix(parsed.content) : parsed.content;
    const roleLabel = proxied ? member.role + '｜ChatGPT 代班' : member.role;
    const message = await insertMessage(client, WORKSPACE, meetingId, {
      senderId: member.id, senderName: member.name, roleLabel, content, needsDecision: parsed.needsDecision,
    });
    if (!message) {
      await finishBudget?.(409, 'meeting_closed');
      await release();
      return (await getMeeting(client, WORKSPACE, meetingId)) ? errorResponse(409, 'meeting_closed', '這場會議已經關閉。') : notFound();
    }
    if (triggerMessageId) await finishAiReply(client, WORKSPACE, meetingId, triggerMessageId, aiId, 'replied', message.id);
    const room: MeetingRoomData | null = await loadRoom(client, meetingId, deps, env);
    await finishBudget?.(201);
    return jsonResponse(201, { ok: true, data: { status: 'replied', message, room, ...(proxied ? { proxiedBy: 'openai' as const } : {}) } });
  } catch (error) {
    await finishBudget?.(502, 'meetings_db_error');
    await release();
    throw error;
  }
}
