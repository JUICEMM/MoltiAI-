// 老闆點名後要通知哪些 AI。只有 senderId === 'boss' 才會產生 pendingMentions，避免 AI 互點造成循環。
import type { Env } from '../auth/config';
import type { SqlClient } from '../../../services/db/client';
import { claimAiReply, finishAiReply, releaseAiReplyClaim } from '../../../services/db/meetings';
import { parseMentions, type Meeting, type MeetingAiId, type MeetingMessage } from '../../../src/meeting/model';
import { dispatchMeetingWebhook, mentionEvent, WEBHOOK_POST_TIMEOUT_MS } from './providers';
import { aiReadiness, type AiReadiness } from './registry';
import { WORKSPACE, type MeetingDeps } from './store';

export interface PendingMention { aiId: MeetingAiId; configured: boolean; mode: AiReadiness['mode'] }

export function collectPendingMentions(senderId: string, content: string, env: Env): PendingMention[] {
  if (senderId !== 'boss') return [];
  return parseMentions(content).map((aiId) => ({ aiId, ...aiReadiness(env, aiId) }));
}

export interface MentionDispatchDeps extends MeetingDeps {
  fetchImpl?: typeof fetch;
}

/** 已設定的 webhook AI（金總經理、探吉 webhook）在發言當下就由伺服器叫醒，手機立刻關掉也不漏。 */
export async function dispatchConfiguredWebhooks(
  client: SqlClient,
  meeting: Meeting,
  trigger: MeetingMessage,
  pending: readonly PendingMention[],
  env: Env,
  deps: MentionDispatchDeps,
): Promise<void> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? new Date();
  for (const item of pending) {
    if (!item.configured || item.mode !== 'webhook') continue;
    const claim = await claimAiReply(client, WORKSPACE, meeting.id, trigger.id, item.aiId, now);
    if (!claim.claimed) continue;
    const result = await dispatchMeetingWebhook(env, item.aiId, mentionEvent(meeting, trigger, now), fetchImpl, WEBHOOK_POST_TIMEOUT_MS, now);
    if (result.ok) await finishAiReply(client, WORKSPACE, meeting.id, trigger.id, item.aiId, 'dispatched', null);
    else await releaseAiReplyClaim(client, WORKSPACE, meeting.id, trigger.id, item.aiId);
  }
}
