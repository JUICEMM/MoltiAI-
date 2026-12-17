import { describe, expect, it } from 'vitest';
import { computeKpis, formatKpi, parseDay, taipeiDate } from '../src/kpi/model';
import { handleKpi } from '../server/lib/kpi/handler';
import type { Table } from '../src/leads/model';

// 合成測試資料（example.invalid，不是真實客戶）。
const NOW = new Date('2026-12-17T03:00:00Z'); // 台北 12/17 11:00
const CRM: Table = [
  ['收到時間', '公司名稱', '產品', '預估金額', '階段', '備註', '下次追蹤日', '分流'],
  ['2026-12-17 09:00', '甲測試', 'Filmora', '', '需求確認', '', '2026-12-16', ''],
  ['2026-12-16 10:00', '乙測試', 'PDFelement', '已報價', '已寄出｜待回覆', '', '2026-12-20', ''],
  ['2026/12/17', '丙測試', 'EdrawMax', '', '成交', '報價#0000054 已付', '2026-12-01', ''],
  ['2026-11-01', '丁測試', 'Filmora', '', '流失', '報價#0000056', '2026-12-01', ''],
  ['2026-11-02', '戊測試', 'Filmora', '', '培育', '', '2026-12-10', 'STOP｜x'],
  ['2026-11-03', '己測試', 'Filmora', '', '培育', '', '2026-12-10', ''],
];
const LEADS: Table = [
  ['單位', '可否進入寄信前檢查'],
  ['A 測試', '可'], ['B 測試', '否'], ['C 測試', '待確認'], ['D 測試', '可'],
];
const byKey = (p: ReturnType<typeof computeKpis>, k: string) => p.kpis.find((x) => x.key === k)!;

describe('KPI（只用真實欄位，未知不補 0）', () => {
  const p = computeKpis({ leads: LEADS, crm: CRM, now: NOW });
  it('日期與台北時區', () => {
    expect(taipeiDate(new Date('2026-12-16T17:00:00Z'))).toBe('2026-12-17');
    expect(parseDay('2026/1/5 9:00')).toBe('2026-01-05');
    expect(parseDay('待確認')).toBeNull();
  });
  it("Today's Leads 依收到時間", () => expect(byKey(p, 'leads-today').value).toBe(2));
  it('Qualified Leads 有分子分母', () => expect(byKey(p, 'qualified')).toMatchObject({ value: 2, numerator: 2, denominator: 4 }));
  it('Follow-up Queue 排除成交／流失／STOP、只算到期', () => expect(byKey(p, 'followup').value).toBe(2));
  it('Proposals Sent 依報價單號或已報價', () => expect(byKey(p, 'proposals').value).toBe(3));
  it('Deals Closed', () => expect(byKey(p, 'deals').value).toBe(1));
  it('Revenue 一律未知並附原因（沒有實收欄位）', () => {
    const r = byKey(p, 'revenue');
    expect(r.value).toBeNull();
    expect(r.reason).toMatch(/實收/);
    expect(formatKpi(r)).toBe('未知');
  });
  it('Conversion Rate = 成交 ÷ 已聯絡，顯示分子分母', () => {
    expect(byKey(p, 'conversion')).toMatchObject({ numerator: 1, denominator: 4, value: 25 });
    expect(formatKpi(byKey(p, 'conversion'))).toBe('25.0%');
  });
  it('Pipeline 摘要計數總和等於列數', () => {
    expect(p.pipeline!.total).toBe(6);
    expect(p.pipeline!.stages.reduce((a, s) => a + s.count, 0)).toBe(6);
    expect(p.latestReceived).toBe('2026-12-17');
  });
  it('讀不到 CRM 時全部未知，不顯示 0', () => {
    const q = computeKpis({ leads: LEADS, crm: null, now: NOW });
    for (const k of q.kpis.filter((x) => x.key !== 'qualified')) expect(k.value).toBeNull();
    expect(q.pipeline).toBeNull();
  });
  it('CRM 缺欄位時該 KPI 未知並寫原因', () => {
    const q = computeKpis({ leads: null, crm: [['公司名稱', '階段'], ['甲', '成交']], now: NOW });
    expect(byKey(q, 'leads-today')).toMatchObject({ value: null, reason: 'CRM 沒有「收到時間」欄' });
    expect(byKey(q, 'followup').value).toBeNull();
    expect(byKey(q, 'qualified')).toMatchObject({ value: null, denominator: null });
    expect(byKey(q, 'deals').value).toBe(1);
  });
  it('已聯絡為 0 時轉換率未知', () => {
    const q = computeKpis({ leads: LEADS, crm: [['公司名稱', '階段'], ['甲', '培育']], now: NOW });
    expect(byKey(q, 'conversion')).toMatchObject({ value: null, denominator: 0 });
  });
});

describe('GET /api/v2/kpi', () => {
  const USER = { kind: 'user', email: 'owner@example.invalid', issuedAt: 0, expiresAt: 0 } as const;
  const read = async () => ({ kind: 'snapshot' as const, leads: LEADS, crm: CRM, pool: null, leadsUpdatedAt: null, crmUpdatedAt: null });
  it('未登入 403、非 GET 405', async () => {
    expect((await handleKpi('GET', null, {}, { read })).status).toBe(403);
    expect((await handleKpi('POST', USER, {}, { read })).status).toBe(405);
  });
  it('回傳計數、不含公司名稱', async () => {
    const res = await handleKpi('GET', USER, {}, { read, now: NOW });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(/甲測試|乙測試|丙測試/);
    expect(JSON.parse(text).data.kpis).toHaveLength(7);
  });
  it('讀取失敗 502、未設定 503', async () => {
    expect((await handleKpi('GET', USER, {}, { read: async () => { throw new Error('leads source: x'); } })).status).toBe(502);
    expect((await handleKpi('GET', USER, {}, { read: async () => ({ missing: ['LEADS_SPREADSHEET_ID'] }) })).status).toBe(503);
  });
});
