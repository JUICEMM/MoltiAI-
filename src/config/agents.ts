// V2-M1：Command Center 的 AI 成員卡（七位）。名稱與分工沿用看板「聯絡 AI」的設定（src/config/ai-contacts.ts）。
// 這裡只放名稱、分工與連結，不放任何狀態或數字；派工紀錄由 /api/v2/agents/activity 讀本站 task_audit 提供。
import type { AgentId } from '../routes';

export interface AgentConfig {
  id: AgentId;
  name: string;
  role: string;
  externalUrl: string;
  /** 站內頁面（DeepSeek 工作台）：同一個分頁開啟。 */
  internal?: boolean;
}

export const AGENTS: readonly AgentConfig[] = [
  { id: 'grok', name: '金總經理（Grok Bot）', role: '統一派工、收回報、晚報', externalUrl: 'https://grok.com' },
  { id: 'chatgpt', name: 'ChatGPT Plus', role: 'Codex 中控、開發信寄送端', externalUrl: 'https://chatgpt.com/' },
  { id: 'claude', name: 'Claude Pro／Duet', role: '寫程式、V2 網站；金總經理用量用完時接手', externalUrl: 'https://claude.ai/new' },
  { id: 'gemini', name: 'Gemini Pro', role: '研究、簡報、知識庫', externalUrl: 'https://gemini.google.com/app' },
  { id: 'muse', name: 'Muse AI（Meta AI）', role: 'IG、FB、Threads 內容', externalUrl: 'https://www.meta.ai/' },
  { id: 'copilot', name: 'M365 Copilot', role: '文件與數據報告', externalUrl: 'https://copilot.microsoft.com/' },
  { id: 'deepseek', name: 'DeepSeek', role: '部門 Agent 工作台（站內，由 DeepSeek 執行）', externalUrl: '/deepseek', internal: true },
];

export const agentById = (id: AgentId): AgentConfig => AGENTS.find((agent) => agent.id === id) ?? AGENTS[0];

/** The seven KPI cards of V2-M2 (names only; values arrive with M2). */
export const KPI_NAMES = [
  { key: 'leads-today', label: "Today's Leads" },
  { key: 'qualified', label: 'Qualified Leads' },
  { key: 'followup', label: 'Follow-up Queue' },
  { key: 'proposals', label: 'Proposals Sent' },
  { key: 'deals', label: 'Deals Closed' },
  { key: 'revenue', label: 'Revenue' },
  { key: 'conversion', label: 'Conversion Rate' },
] as const;
