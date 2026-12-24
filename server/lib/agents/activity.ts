// GET /api/v2/agents/activity：V2-M1。讀本站 task_audit（Neon），只回傳計數、時間、路由與結果。
// 規則（只用稽核紀錄實際寫入的欄位，見 server/lib/metering.ts）：
// - 金總經理（Grok Bot）：POST /api/grok/tasks（只接受 Grok 的機器權杖派工）。
// - ChatGPT Plus：POST /api/grok/tasks 且 target = codex 或 chatgpt。
// - Gemini Pro：POST /api/grok/tasks 且 target = gemini。
// - M365 Copilot：POST /api/grok/tasks 且 target = copilot。
// - DeepSeek：呼叫 DeepSeek 的路由（services 含 deepseek）：POST /api/agents/run、POST /api/video/analyze、POST /api/v2/meetings/:id/deepseek。
// - Claude Pro／Duet、Muse AI：本站沒有會寫入這兩位的派工路由 → recorded = false，次數為 null，不顯示 0。
// 七位都沒有即時狀態或 heartbeat 來源；畫面要明講，不顯示假狀態。
// 資料庫未設定或讀取失敗時回 503/502，不回 0。

import type { Principal } from '../auth/authorize';
import type { Env } from '../auth/config';
import { errorResponse, jsonResponse } from '../http';
import { DEFAULT_WORKSPACE_ID } from '../workspace';
import { getSqlClient, type DbAccess } from '../../../services/db/client';
import { listRecentTaskAudit, type TaskAuditRow } from '../../../services/db/task-audit';
import { taipeiDate } from '../../../src/kpi/model';
import type { ActivityAgentId, ActivityEntry, ActivityPayload, AgentActivity } from '../../../src/agents/activity';

const isGrokDispatch = (r: TaskAuditRow) => r.route === 'POST /api/grok/tasks';

const RULES: Record<ActivityAgentId, { recorded: boolean; rule: string; match: (r: TaskAuditRow) => boolean }> = {
  grok: { recorded: true, rule: '本站收到的 Grok 派工（POST /api/grok/tasks）', match: isGrokDispatch },
  chatgpt: { recorded: true, rule: '經本站派給 Codex／ChatGPT 的任務（POST /api/grok/tasks，target = codex 或 chatgpt）', match: (r) => isGrokDispatch(r) && (r.target === 'codex' || r.target === 'chatgpt') },
  claude: { recorded: false, rule: '本站沒有會記錄派給 Claude 的路由，因此沒有派工紀錄可顯示（不代表沒有派工）。', match: () => false },
  gemini: { recorded: true, rule: '經本站派給 Gemini 的任務（POST /api/grok/tasks，target = gemini）', match: (r) => isGrokDispatch(r) && r.target === 'gemini' },
  muse: { recorded: false, rule: '本站沒有會記錄派給 Muse 的路由，因此沒有派工紀錄可顯示（不代表沒有派工）。', match: () => false },
  copilot: { recorded: true, rule: '經本站派給 Copilot 的任務（POST /api/grok/tasks，target = copilot）', match: (r) => isGrokDispatch(r) && r.target === 'copilot' },
  deepseek: { recorded: true, rule: '本站呼叫 DeepSeek 的執行（POST /api/agents/run 部門 Agent、POST /api/video/analyze 影片分析、會議室一鍵發言）', match: (r) => r.services.includes('deepseek') },
};
export const ACTIVITY_ORDER: ActivityAgentId[] = ['grok', 'chatgpt', 'claude', 'gemini', 'muse', 'copilot', 'deepseek'];
const SCAN_LIMIT = 200;

export interface ActivityDeps {
  db?: DbAccess;
  now?: Date;
  list?: (db: DbAccess & { ok: true }, workspaceId: string, limit: number) => Promise<TaskAuditRow[]>;
}

const time = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
};

export function summarizeActivity(rows: readonly TaskAuditRow[], now: Date): ActivityPayload {
  const today = taipeiDate(now);
  const weekAgo = now.getTime() - 7 * 86400 * 1000;
  const sorted = [...rows].sort((a, b) => time(b.occurredAt) - time(a.occurredAt));
  const agents: AgentActivity[] = ACTIVITY_ORDER.map((id) => {
    const def = RULES[id];
    if (!def.recorded) return { id, recorded: false, today: null, last7Days: null, lastAt: null, lastStatus: null, rule: def.rule };
    const mine = sorted.filter(def.match);
    return {
      id,
      recorded: true,
      today: mine.filter((r) => time(r.occurredAt) > 0 && taipeiDate(new Date(r.occurredAt)) === today).length,
      last7Days: mine.filter((r) => time(r.occurredAt) >= weekAgo).length,
      lastAt: mine[0]?.occurredAt ?? null,
      lastStatus: mine[0]?.status ?? null,
      rule: def.rule,
    };
  });
  const recent: ActivityEntry[] = sorted.slice(0, 20).map((r) => ({
    at: r.occurredAt,
    route: r.route,
    target: r.target,
    status: r.status,
    httpStatus: r.httpStatus,
    agents: ACTIVITY_ORDER.filter((id) => RULES[id].match(r)),
  }));
  return {
    readOnly: true,
    asOfDate: today,
    scanLimit: SCAN_LIMIT,
    scanned: rows.length,
    agents,
    recent,
    note: '來源：本站 Neon 稽核紀錄 task_audit 最近 ' + SCAN_LIMIT + ' 筆（只記路由、結果與時間，不記任務內容）。'
      + (rows.length >= SCAN_LIMIT ? '已讀滿 ' + SCAN_LIMIT + ' 筆，更早的紀錄沒有算進去。' : '')
      + '七位 AI 成員都沒有即時狀態或 heartbeat 來源，這裡只顯示經本站的派工／執行紀錄。',
  };
}

export async function handleAgentActivity(method: string, principal: Principal | null | undefined, env: Env, deps: ActivityDeps = {}): Promise<Response> {
  if (method !== 'GET' && method !== 'HEAD') return errorResponse(405, 'method_not_allowed', '只接受 GET。', { allow: 'GET' });
  if (!principal || principal.kind !== 'user') return errorResponse(403, 'forbidden', '請用授權帳號登入後再查看。');
  const db = deps.db ?? getSqlClient(env);
  if (!db.ok) return errorResponse(503, 'database_not_configured', '資料庫未設定（DATABASE_URL），無法讀取本站派工紀錄。');
  try {
    const list = deps.list ?? ((d, ws, limit) => listRecentTaskAudit(d.client, ws, limit));
    const rows = await list(db, DEFAULT_WORKSPACE_ID, SCAN_LIMIT);
    return jsonResponse(200, { ok: true, data: summarizeActivity(rows, deps.now ?? new Date()) });
  } catch (error) {
    console.error('[agents] activity read failed:', error instanceof Error ? error.name : 'unknown');
    return errorResponse(502, 'activity_read_failed', '讀取本站派工紀錄失敗，暫時不顯示數字。');
  }
}
