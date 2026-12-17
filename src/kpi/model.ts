// V2-M2 KPI 與 V2-M3 Pipeline 摘要：只用試算表的真實欄位計算（純函式，伺服器與測試共用）。
// 規則：欄位不存在或分母未知時，值為 null 並附原因（畫面顯示「未知」），絕不補 0 或估算。

import { classifyStage, CRM_CLASSES, tableToRecords, type CrmClass, type Table } from '../leads/model';

export type KpiKey = 'leads-today' | 'qualified' | 'followup' | 'proposals' | 'deals' | 'revenue' | 'conversion';

export interface Kpi {
  key: KpiKey;
  label: string;
  /** null = 未知（見 reason）。 */
  value: number | null;
  /** 比率類 KPI 的分子與分母；分母未知時 denominator 為 null。 */
  numerator?: number | null;
  denominator?: number | null;
  unit?: '家' | '件' | '%' | 'TWD';
  definition: string;
  reason?: string;
  source: string;
}

export interface PipelineStage { crmClass: CrmClass; count: number }

export interface KpiPayload {
  readOnly: true;
  asOfDate: string;
  kpis: Kpi[];
  pipeline: { total: number; stages: PipelineStage[] } | null;
  pipelineReason?: string;
  latestReceived: string | null;
  source: { leadsUpdatedAt: string | null; crmUpdatedAt: string | null; fetchedAt: string };
}

const CRM_SOURCE = 'CRM 試算表「銷售追蹤」分頁（唯讀）';
const LEADS_SOURCE = '潛在客戶試算表（唯讀）';
const CLOSED_FOR_FOLLOWUP: readonly CrmClass[] = ['成交', '流失', '退信', '無回覆或暫停'];
const CONTACTED: readonly CrmClass[] = ['有回覆', '已寄出等待回覆', '無回覆或暫停', '流失', '成交'];

/** 台北時間的 YYYY-MM-DD。 */
export function taipeiDate(now: Date): string {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 只取開頭的日期（YYYY-MM-DD 或 YYYY/M/D），其他格式視為沒有日期。 */
export function parseDay(value: string | undefined): string | null {
  const m = /^\s*(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(value ?? '');
  if (!m) return null;
  return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
}

const has = (headers: Set<string>, name: string) => headers.has(name);

export function computeKpis(input: { leads: Table | null; crm: Table | null; now: Date; leadsUpdatedAt?: string | null; crmUpdatedAt?: string | null }): KpiPayload {
  const today = taipeiDate(input.now);
  const crmRecords = input.crm ? tableToRecords(input.crm, ['公司名稱', '階段']).filter((r) => r['公司名稱']) : null;
  const headers = new Set(crmRecords && crmRecords.length ? Object.keys(crmRecords[0]) : []);
  const crmMissing = crmRecords === null ? '讀不到 CRM「銷售追蹤」分頁（或缺少「公司名稱」「階段」欄）' : null;
  const rows = (crmRecords ?? []).map((r) => ({ r, cls: classifyStage(r['階段']) }));
  const kpis: Kpi[] = [];

  // Today's Leads
  if (crmMissing || !has(headers, '收到時間')) {
    kpis.push({ key: 'leads-today', label: "Today's Leads", value: null, unit: '家', definition: 'CRM「收到時間」為今天（台北）的列數', reason: crmMissing ?? 'CRM 沒有「收到時間」欄', source: CRM_SOURCE });
  } else {
    kpis.push({ key: 'leads-today', label: "Today's Leads", value: rows.filter(({ r }) => parseDay(r['收到時間']) === today).length, unit: '家', definition: 'CRM「收到時間」為今天（台北 ' + today + '）的列數', source: CRM_SOURCE });
  }

  // Qualified Leads
  const leadRecords = input.leads ? tableToRecords(input.leads, ['單位']).filter((r) => r['單位']) : null;
  const precheckCol = leadRecords && leadRecords.length ? ['可否進入寄信前檢查', '可否進入寄信前去重檢查'].find((c) => c in leadRecords[0]) : undefined;
  if (!leadRecords || !precheckCol) {
    kpis.push({ key: 'qualified', label: 'Qualified Leads', value: null, numerator: null, denominator: leadRecords ? leadRecords.length : null, unit: '家', definition: '潛在客戶試算表「可否進入寄信前檢查」= 可 的家數', reason: !leadRecords ? '讀不到潛在客戶試算表' : '潛在客戶試算表沒有「可否進入寄信前檢查」欄', source: LEADS_SOURCE });
  } else {
    const ok = leadRecords.filter((r) => /^(可|是|yes)/i.test((r[precheckCol] ?? '').normalize('NFKC').trim())).length;
    kpis.push({ key: 'qualified', label: 'Qualified Leads', value: ok, numerator: ok, denominator: leadRecords.length, unit: '家', definition: '潛在客戶試算表「可否進入寄信前檢查」= 可 的家數（分母：名單總家數）', source: LEADS_SOURCE });
  }

  // Follow-up Queue
  if (crmMissing || !has(headers, '下次追蹤日')) {
    kpis.push({ key: 'followup', label: 'Follow-up Queue', value: null, unit: '件', definition: 'CRM「下次追蹤日」≤ 今天、且未成交／流失／退信／暫停、分流不含 STOP', reason: crmMissing ?? 'CRM 沒有「下次追蹤日」欄', source: CRM_SOURCE });
  } else {
    const due = rows.filter(({ r, cls }) => {
      const day = parseDay(r['下次追蹤日']);
      return day !== null && day <= today && !CLOSED_FOR_FOLLOWUP.includes(cls) && !/stop/i.test(r['分流'] ?? '');
    }).length;
    kpis.push({ key: 'followup', label: 'Follow-up Queue', value: due, unit: '件', definition: 'CRM「下次追蹤日」≤ 今天、且未成交／流失／退信／暫停、「分流」不含 STOP 的列數', source: CRM_SOURCE });
  }

  // Proposals Sent
  if (crmMissing || (!has(headers, '備註') && !has(headers, '預估金額'))) {
    kpis.push({ key: 'proposals', label: 'Proposals Sent', value: null, unit: '件', definition: 'CRM「備註」含報價單號或「預估金額」= 已報價 的列數', reason: crmMissing ?? 'CRM 沒有「備註」或「預估金額」欄', source: CRM_SOURCE });
  } else {
    const sent = rows.filter(({ r }) => /報價\s*#\s*\d+/.test(r['備註'] ?? '') || (r['預估金額'] ?? '').trim() === '已報價').length;
    kpis.push({ key: 'proposals', label: 'Proposals Sent', value: sent, unit: '件', definition: 'CRM「備註」含報價單號（報價#數字）或「預估金額」= 已報價 的列數（歷史累計）', source: CRM_SOURCE });
  }

  // Deals Closed
  const won = rows.filter(({ cls }) => cls === '成交').length;
  kpis.push(crmMissing
    ? { key: 'deals', label: 'Deals Closed', value: null, unit: '件', definition: 'CRM「階段」為成交的列數', reason: crmMissing, source: CRM_SOURCE }
    : { key: 'deals', label: 'Deals Closed', value: won, unit: '件', definition: 'CRM「階段」以「成交」開頭的列數（歷史累計）', source: CRM_SOURCE });

  // Revenue：CRM 沒有實收欄位，只有已付款才算實收。
  kpis.push({ key: 'revenue', label: 'Revenue', value: null, unit: 'TWD', definition: '已付款的實收金額', reason: 'CRM 只有「預估金額」，沒有實收欄位；Wix 付款紀錄尚未接上本站。只有已付款才算實收，所以不顯示數字。', source: CRM_SOURCE + '；Wix 付款（未接）' });

  // Conversion Rate
  if (crmMissing) {
    kpis.push({ key: 'conversion', label: 'Conversion Rate', value: null, numerator: null, denominator: null, unit: '%', definition: '成交 ÷ 已聯絡', reason: crmMissing, source: CRM_SOURCE });
  } else {
    const contacted = rows.filter(({ cls }) => CONTACTED.includes(cls)).length;
    kpis.push(contacted === 0
      ? { key: 'conversion', label: 'Conversion Rate', value: null, numerator: won, denominator: 0, unit: '%', definition: '成交 ÷ 已聯絡', reason: '已聯絡家數為 0，無法計算比率', source: CRM_SOURCE }
      : { key: 'conversion', label: 'Conversion Rate', value: Math.round((won / contacted) * 1000) / 10, numerator: won, denominator: contacted, unit: '%', definition: '成交 ÷ 已聯絡（階段為有回覆、已寄出等待回覆、無回覆或暫停、流失、成交）', source: CRM_SOURCE });
  }

  const received = crmRecords && has(headers, '收到時間') ? rows.map(({ r }) => parseDay(r['收到時間'])).filter((d): d is string => !!d).sort() : [];
  return {
    readOnly: true,
    asOfDate: today,
    kpis,
    pipeline: crmMissing ? null : { total: rows.length, stages: CRM_CLASSES.map((crmClass) => ({ crmClass, count: rows.filter((x) => x.cls === crmClass).length })) },
    pipelineReason: crmMissing ?? undefined,
    latestReceived: received.length ? received[received.length - 1] : null,
    source: { leadsUpdatedAt: input.leadsUpdatedAt ?? null, crmUpdatedAt: input.crmUpdatedAt ?? null, fetchedAt: input.now.toISOString() },
  };
}

/** 畫面用：null 一律顯示「未知」。 */
export function formatKpi(k: Kpi): string {
  if (k.value === null) return '未知';
  if (k.unit === '%') return k.value.toFixed(1) + '%';
  return k.value.toLocaleString('zh-TW') + (k.unit && k.unit !== 'TWD' ? ' ' + k.unit : '');
}

