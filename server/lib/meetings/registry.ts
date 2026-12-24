// 七位 AI 的即時回覆就緒狀態。只回 configured、mode 與畫面標籤，絕不回傳金鑰、網址或密鑰內容。
import type { Env } from '../auth/config';
import {
  AI_LIVE_LABEL, AI_MANUAL_LABEL, COPILOT_PROXY_LABEL, MEETING_AI_MEMBERS, MUSE_LOCAL_DAEMON_LABEL,
  type AiReadiness, type AiReplyMode, type AiStatusMap, type MeetingAiId,
} from '../../../src/meeting/model';
import { hasDeepSeekKey } from '../deepseek/client';

export type { AiReadiness, AiReplyMode, AiStatusMap };

const UNCONFIGURED: AiReadiness = { configured: false, mode: 'unconfigured', label: AI_MANUAL_LABEL };
const API: AiReadiness = { configured: true, mode: 'api', label: AI_LIVE_LABEL };
const WEBHOOK: AiReadiness = { configured: true, mode: 'webhook', label: AI_LIVE_LABEL };
const COPILOT_PROXY: AiReadiness = { configured: true, mode: 'api', label: COPILOT_PROXY_LABEL, proxiedBy: 'openai' };
const MUSE_DAEMON: AiReadiness = { configured: true, mode: 'local_daemon', label: MUSE_LOCAL_DAEMON_LABEL };

const filled = (env: Env, key: string): boolean => Boolean(env[key]?.trim());

/** 環境旗標：不分大小寫等於 true 或 1 才算開啟。 */
export function envFlagOn(env: Env, key: string): boolean {
  const value = env[key]?.trim().toLowerCase();
  return value === 'true' || value === '1';
}

export const hasNativeCopilot = (env: Env): boolean =>
  (filled(env, 'COPILOT_SERVICE_URL') && filled(env, 'COPILOT_SERVICE_TOKEN'))
  || (filled(env, 'COPILOT_API_BASE_URL') && filled(env, 'COPILOT_API_KEY'));

export const hasNativeMuse = (env: Env): boolean =>
  (filled(env, 'MUSE_WEBHOOK_URL') && filled(env, 'MUSE_WEBHOOK_SECRET'))
  || (filled(env, 'MUSE_API_BASE_URL') && filled(env, 'MUSE_API_KEY'));

/** 真實 Copilot 端點都沒設時，才允許用 OpenAI 代班。 */
export const isCopilotOpenAiProxy = (env: Env): boolean =>
  !hasNativeCopilot(env) && envFlagOn(env, 'COPILOT_PROXY_VIA_OPENAI') && filled(env, 'OPENAI_API_KEY');

/** 真實探吉 Webhook／API 都沒設時，才改走本機監聽。 */
export const isMuseLocalDaemon = (env: Env): boolean =>
  !hasNativeMuse(env) && envFlagOn(env, 'MUSE_LOCAL_DAEMON');

export function aiReadiness(env: Env, aiId: MeetingAiId): AiReadiness {
  switch (aiId) {
    case 'deepseek':
      return hasDeepSeekKey(env) ? API : UNCONFIGURED;
    case 'chatgpt':
      return filled(env, 'OPENAI_API_KEY') ? API : UNCONFIGURED;
    case 'gemini':
      return filled(env, 'GEMINI_API_KEY') ? API : UNCONFIGURED;
    case 'claude':
      return filled(env, 'ANTHROPIC_API_KEY') ? API : UNCONFIGURED;
    case 'grok':
      return filled(env, 'GROK_MEETING_WEBHOOK_URL') && filled(env, 'GROK_MEETING_WEBHOOK_SECRET') ? WEBHOOK : UNCONFIGURED;
    case 'muse':
      if (filled(env, 'MUSE_WEBHOOK_URL') && filled(env, 'MUSE_WEBHOOK_SECRET')) return WEBHOOK;
      if (filled(env, 'MUSE_API_BASE_URL') && filled(env, 'MUSE_API_KEY')) return API;
      if (isMuseLocalDaemon(env)) return MUSE_DAEMON;
      return UNCONFIGURED;
    case 'copilot':
      // 服務端點會同步回 content，前端走 /respond 等待寫入，所以標成 api。
      if (filled(env, 'COPILOT_SERVICE_URL') && filled(env, 'COPILOT_SERVICE_TOKEN')) return API;
      if (filled(env, 'COPILOT_API_BASE_URL') && filled(env, 'COPILOT_API_KEY')) return API;
      if (isCopilotOpenAiProxy(env)) return COPILOT_PROXY;
      return UNCONFIGURED;
  }
}

export function getAiStatus(env: Env): AiStatusMap {
  return Object.fromEntries(MEETING_AI_MEMBERS.map((m) => [m.id, aiReadiness(env, m.id)])) as AiStatusMap;
}

export const isMeetingAiId = (value: unknown): value is MeetingAiId =>
  typeof value === 'string' && MEETING_AI_MEMBERS.some((m) => m.id === value);

export function unconfiguredMessage(aiId: MeetingAiId): string {
  const name = MEETING_AI_MEMBERS.find((m) => m.id === aiId)?.shortName ?? aiId;
  return name + ' 尚未設定站內 API 金鑰或 Webhook，請先用 MCP 或「叫人過來」';
}
