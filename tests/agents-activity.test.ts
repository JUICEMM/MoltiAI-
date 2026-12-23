import { describe, expect, it } from 'vitest';
import { handleAgentActivity, summarizeActivity } from '../server/lib/agents/activity';
import { AGENTS } from '../src/config/agents';
import { AGENT_IDS } from '../src/routes';
import type { TaskAuditRow } from '../services/db/task-audit';
import type { ActivityPayload } from '../src/agents/activity';

// 合成稽核紀錄（不含任何任務內容或客戶資料）。
const NOW = new Date('2026-12-23T03:00:00Z'); // 台北 12/23 11:00
let seq = 0;
const row = (route: string, occurredAt: string, extra: Partial<TaskAuditRow> = {}): TaskAuditRow => ({
  id: String(++seq),
  workspaceId: 'default',
  occurredAt,
  route,
  services: [],
  target: null,
  taskKey: null,
  status: 'succeeded',
  httpStatus: 200,
  actorKind: 'user',
  ...extra,
});

const ROWS: TaskAuditRow[] = [
  row('POST /api/grok/tasks', '2026-12-23T01:00:00Z', { target: 'codex', actorKind: 'machine' }),
  row('POST /api/grok/tasks', '2026-12-22T01:00:00Z', { target: 'gemini', actorKind: 'machine' }),
  row('POST /api/grok/tasks', '2026-12-10T01:00:00Z', { target: 'copilot', actorKind: 'machine' }),
  row('POST /api/agents/run', '2026-12-23T02:00:00Z', { services: ['deepseek'] }),
  row('POST /api/video/analyze', '2026-12-20T02:00:00Z', { services: ['deepseek', 'youtube'] }),
  row('POST /api/video/render', '2026-12-23T02:30:00Z', { services: ['render-worker'] }),
];

const user = { kind: "user", email: "owner@example.com", issuedAt: 0, expiresAt: 4102444800 } as const;
const byId = (p: ActivityPayload, id: string) => p.agents.find((a) => a.id === id)!;

describe('V2-M1 AI 成員狀態（只依本站 task_audit）', () => {
  it('七位 AI 成員，與路由 ID 一致', () => {
    expect(AGENTS.map((a) => a.id)).toEqual([...AGENT_IDS]);
    expect(AGENTS).toHaveLength(7);
    expect(summarizeActivity(ROWS, NOW).agents.map((a) => a.id)).toEqual([...AGENT_IDS]);
  });

  it('依路由與 target 計算今天、最近 7 天與最後一次', () => {
    const p = summarizeActivity(ROWS, NOW);
    expect(byId(p, 'grok')).toMatchObject({ recorded: true, today: 1, last7Days: 2 });
    expect(byId(p, 'chatgpt')).toMatchObject({ recorded: true, today: 1, last7Days: 1, lastAt: '2026-12-23T01:00:00Z' });
    expect(byId(p, 'gemini')).toMatchObject({ recorded: true, today: 0, last7Days: 1 });
    expect(byId(p, 'copilot')).toMatchObject({ recorded: true, today: 0, last7Days: 0, lastAt: '2026-12-10T01:00:00Z' });
    expect(byId(p, 'deepseek')).toMatchObject({ recorded: true, today: 1, last7Days: 2, lastAt: '2026-12-23T02:00:00Z' });
  });

  it('Claude、Muse 沒有紀錄來源：次數為 null，不顯示 0', () => {
    const p = summarizeActivity(ROWS, NOW);
    for (const id of ['claude', 'muse']) {
      expect(byId(p, id)).toMatchObject({ recorded: false, today: null, last7Days: null, lastAt: null });
    }
  });

  it('沒有任何紀錄時，有來源的 AI 是 0 次、最後一次為 null', () => {
    const p = summarizeActivity([], NOW);
    expect(byId(p, 'grok')).toMatchObject({ today: 0, lastAt: null });
  });

  it('近期紀錄只含路由、結果與時間', () => {
    const p = summarizeActivity(ROWS, NOW);
    expect(p.recent[0].route).toBe('POST /api/video/render');
    expect(Object.keys(p.recent[0]).sort()).toEqual(['agents', 'at', 'httpStatus', 'route', 'status', 'target']);
  });

  it('非登入使用者（機器權杖）不能讀', async () => {
    const res = await handleAgentActivity('GET', { kind: 'machine', name: 'v2' }, {}, { db: { ok: false, reason: 'not_configured' } });
    expect(res.status).toBe(403);
  });

  it('只接受 GET', async () => {
    const res = await handleAgentActivity('POST', user, {}, { db: { ok: false, reason: 'not_configured' } });
    expect(res.status).toBe(405);
  });

  it('資料庫未設定回 503，不回 0', async () => {
    const res = await handleAgentActivity('GET', user, {}, { db: { ok: false, reason: 'not_configured' } });
    expect(res.status).toBe(503);
    expect(await res.text()).not.toMatch(/"today"/);
  });

  it('讀取失敗回 502，且錯誤訊息不外洩', async () => {
    const res = await handleAgentActivity('GET', user, {}, {
      db: { ok: true, client: { query: async () => [] } },
      list: async () => { throw new Error('secret-detail postgres://user:pw@host/db'); },
    });
    expect(res.status).toBe(502);
    expect(await res.text()).not.toMatch(/secret-detail|postgres/);
  });

  it('成功時回傳七位成員', async () => {
    const res = await handleAgentActivity('GET', user, {}, {
      db: { ok: true, client: { query: async () => [] } },
      list: async () => ROWS,
      now: NOW,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; data: ActivityPayload };
    expect(body.data.agents).toHaveLength(7);
  });
});
