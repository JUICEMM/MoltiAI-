// 七位 AI 的即時回覆就緒狀態。只回 configured 與 mode，絕不回傳金鑰、網址或密鑰內容。
import type { Env } from '../auth/config';
import { MEETING_AI_MEMBERS, type MeetingAiId } from '../../../src/meeting/model';
import { hasDeepSeekKey } from '../deepseek/client';

export type AiReplyMode = 'api' | 'webhook' | 'unconfigured';
export interface AiReadiness { configured: boolean; mode: AiReplyMode }
export type AiStatusMap = Record<MeetingAiId, AiReadiness>;

const UNCONFIGURED: AiReadiness = { configured: false, mode: 'unconfigured' };
const API: AiReadiness = { configured: true, mode: 'api' };
const WEBHOOK: AiReadiness = { configured: true, mode: 'webhook' };

const filled = (env: Env, key: string): boolean => Boolean(env[key]?.trim());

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
      return UNCONFIGURED;
    case 'copilot':
      // 服務端點會同步回 content，前端走 /respond 等待寫入，所以標成 api。
      if (filled(env, 'COPILOT_SERVICE_URL') && filled(env, 'COPILOT_SERVICE_TOKEN')) return API;
      if (filled(env, 'COPILOT_API_BASE_URL') && filled(env, 'COPILOT_API_KEY')) return API;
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
