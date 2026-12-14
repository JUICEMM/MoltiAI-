// Agent cards on the Command Center. External links are Michael's decision 6 (verified 2026-12-10, PRD 7.1).
// Status, current task, daily usage and last sync come from real sources in V2-M1; nothing here is a metric.
import type { AgentId } from '../routes';

export interface AgentConfig {
  id: AgentId;
  name: string;
  role: string;
  externalUrl: string;
}

export const AGENTS: readonly AgentConfig[] = [
  { id: 'grok', name: 'Grok Premium', role: 'CEO Assistant · Project Director · QA Manager', externalUrl: 'https://grok.com' },
  { id: 'codex', name: 'ChatGPT Codex Plus', role: 'Lead Generation · Cold Email · Video Factory · Automation · System Development', externalUrl: 'https://chatgpt.com/codex' },
  { id: 'gemini', name: 'Gemini Pro', role: 'Research · PPT Creation · Knowledge Base · Documentation', externalUrl: 'https://gemini.google.com' },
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
