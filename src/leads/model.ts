// 找潛在客戶：伺服器與前端共用的純函式（無網路、無寫入）。伺服器用它整理試算表資料，前端用它搜尋與篩選。

/** CRM「階段」欄的固定分類（不用 AI）。順序即判斷優先序。 */
export const CRM_CLASSES = ['成交', '退信', '流失', '無回覆或暫停', '有回覆', '已寄出等待回覆', '未寄、培育或研究中'] as const;
export type CrmClass = (typeof CRM_CLASSES)[number];

const STAGE_RULES: ReadonlyArray<readonly [CrmClass, readonly string[]]> = [
  ['退信', ['退信', 'bounce']],
  ['流失', ['流失', 'closed_lost', '排除', 'exclude', 'low fit']],
  ['無回覆或暫停', ['無回覆', 'no response', 'stop', '暫停', 'pause']],
  ['有回覆', ['需求確認', '資格確認', 'warm lead', '暫無需求', '售後回覆']],
  ['已寄出等待回覆', ['待回覆', '已寄', '冷卻']],
];

export function classifyStage(stage: string | null | undefined): CrmClass {
  const raw = (stage ?? '').normalize('NFKC').trim();
  if (raw.startsWith('成交')) return '成交';
  const lower = raw.toLowerCase();
  for (const [name, needles] of STAGE_RULES) {
    if (needles.some((needle) => lower.includes(needle))) return name;
  }
  return '未寄、培育或研究中';
}

export type Precheck = 'yes' | 'no' | 'pending';

export interface CrmLink {
  company: string;
  stage: string;
  crmClass: CrmClass;
}

export interface Lead {
  id: string;
  name: string;
  evidence: string;
  plan: string;
  product: string;
  timing: string;
  /** 只放公開的單位商務信箱；沒有就是 null。 */
  email: string | null;
  hasPublicEmail: boolean;
  precheck: Precheck;
  precheckNote: string;
  sendStatus: string;
  crmNote: string;
  crmLive: CrmLink | null;
  inResearchPool: boolean;
  sourceUrl: string | null;
  sourceCheck: string;
}

export interface CrmItem {
  company: string;
  product: string;
  stage: string;
  lastContact: string;
}

export interface CrmSummary {
  total: number;
  counts: { crmClass: CrmClass; count: number }[];
  won: CrmItem[];
  replied: CrmItem[];
}

export interface LeadsPayload {
  readOnly: true;
  source: {
    kind: 'google-sheets' | 'snapshot';
    /** 潛在客戶清單最後修改時間（ISO）；查不到為 null。 */
    leadsUpdatedAt: string | null;
    /** CRM 主表最後修改時間（ISO）；查不到為 null。 */
    crmUpdatedAt: string | null;
    /** 伺服器這次讀取資料的時間（ISO）。 */
    fetchedAt: string;
  };
  leads: Lead[];
  crm: CrmSummary | null;
}

export type Table = string[][];

export const cleanText = (value: unknown): string => (typeof value === 'string' ? value : value == null ? '' : String(value)).trim();

/** 比對單位名稱用：全半形統一、去括號內容、去空白、小寫。 */
export function normalizeName(name: string): string {
  return name.normalize('NFKC').replace(/[（(][^）)]*[）)]/g, '').replace(/\s+/g, '').toLowerCase();
}

/** 只允許 http(s) 連結，避免 javascript: 等危險連結被放進畫面。 */
export function safeHttpUrl(value: string): string | null {
  const text = value.trim();
  if (!/^https?:\/\//i.test(text)) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

/** 找出第一個包含所有必要欄名的列當表頭，轉成物件陣列。表頭上方的標題列會被略過。 */
export function tableToRecords(table: Table, required: readonly string[]): Record<string, string>[] {
  const headerIndex = table.findIndex((row) => required.every((name) => row.some((cell) => cleanText(cell) === name)));
  if (headerIndex === -1) return [];
  const header = table[headerIndex].map(cleanText);
  return table.slice(headerIndex + 1)
    .filter((row) => row.some((cell) => cleanText(cell) !== ''))
    .map((row) => Object.fromEntries(header.map((name, i) => [name, cleanText(row[i])])));
}

const pick = (record: Record<string, string>, ...names: string[]): string => {
  for (const name of names) {
    const value = record[name];
    if (value) return value;
  }
  return '';
};

/** 欄名可能每天帶不同日期註記（例如「來源連結檢查（12/16 13:01 重測）」），用開頭比對。 */
const pickPrefix = (record: Record<string, string>, prefix: string): string => {
  const key = Object.keys(record).find((name) => name.startsWith(prefix) && record[name]);
  return key ? record[key] : '';
};

function parsePrecheck(value: string): Precheck {
  const v = value.normalize('NFKC').trim();
  if (/^(可|是|yes)/i.test(v)) return 'yes';
  if (/^(否|不|no)/i.test(v)) return 'no';
  return 'pending';
}

function parseEmail(value: string): string | null {
  const v = value.normalize('NFKC').trim();
  return EMAIL_RE.test(v) ? v : null;
}

interface CrmRow extends CrmItem { key: string; crmClass: CrmClass }

function crmRows(crm: Table): CrmRow[] {
  return tableToRecords(crm, ['公司名稱', '階段']).map((r) => {
    const stage = pick(r, '階段');
    return { company: pick(r, '公司名稱'), product: pick(r, '產品'), stage, lastContact: pick(r, '最後聯絡日'), key: normalizeName(pick(r, '公司名稱')), crmClass: classifyStage(stage) };
  }).filter((r) => r.company);
}

/** 名稱相同，或一方完整包含另一方（至少 4 個字，避免短名誤配）。 */
function sameOrg(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  return shorter.length >= 4 && longer.includes(shorter);
}

export function summarizeCrm(crm: Table): CrmSummary {
  const rows = crmRows(crm);
  const strip = ({ company, product, stage, lastContact }: CrmRow): CrmItem => ({ company, product, stage, lastContact });
  return {
    total: rows.length,
    counts: CRM_CLASSES.map((crmClass) => ({ crmClass, count: rows.filter((r) => r.crmClass === crmClass).length })),
    won: rows.filter((r) => r.crmClass === '成交').map(strip),
    replied: rows.filter((r) => r.crmClass === '有回覆').map(strip),
  };
}

export function buildLeads(leads: Table, crm: Table | null, pool: Table | null): Lead[] {
  const crmList = crm ? crmRows(crm) : [];
  const poolKeys = pool ? tableToRecords(pool, ['公司名稱']).map((r) => normalizeName(pick(r, '公司名稱'))).filter(Boolean) : [];
  return tableToRecords(leads, ['單位']).filter((r) => pick(r, '單位')).map((r, index) => {
    const name = pick(r, '單位');
    const key = normalizeName(name);
    const email = parseEmail(pick(r, '公開商務 Email', '公開商務Email'));
    const emailFlag = pick(r, '有無公開信箱');
    const match = crmList.find((row) => sameOrg(row.key, key));
    return {
      id: pick(r, '編號') || String(index + 1),
      name,
      evidence: pick(r, '公開需求證據'),
      plan: pick(r, '建議方案'),
      product: pick(r, '產品類別') || '未分類',
      timing: pick(r, '時機'),
      email,
      hasPublicEmail: emailFlag ? emailFlag.startsWith('有') && email !== null : email !== null,
      precheck: parsePrecheck(pick(r, '可否進入寄信前檢查', '可否進入寄信前去重檢查')),
      precheckNote: pick(r, '原因／下一步', '可否進入寄信前檢查', '可否進入寄信前去重檢查'),
      sendStatus: pick(r, '寄送狀態') || '待確認',
      crmNote: pick(r, 'CRM 比對'),
      crmLive: match ? { company: match.company, stage: match.stage, crmClass: match.crmClass } : null,
      inResearchPool: poolKeys.some((p) => sameOrg(p, key)),
      sourceUrl: safeHttpUrl(pick(r, '來源連結')),
      sourceCheck: pickPrefix(r, '來源連結檢查'),
    };
  });
}

export interface LeadFilter {
  query: string;
  email: 'all' | 'yes' | 'no';
  precheck: 'all' | Precheck;
  product: string; // 'all' 或產品類別
}

export const EMPTY_FILTER: LeadFilter = { query: '', email: 'all', precheck: 'all', product: 'all' };

const haystack = (lead: Lead): string => [lead.name, lead.evidence, lead.plan, lead.product, lead.email ?? '', lead.crmNote, lead.crmLive?.company ?? '', lead.sendStatus, lead.timing, lead.precheckNote]
  .join('\n').normalize('NFKC').toLowerCase();

/** 關鍵字以空白分隔，全部都要命中（AND），不分大小寫與全半形。 */
export function filterLeads(leads: readonly Lead[], filter: LeadFilter): Lead[] {
  const terms = filter.query.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  return leads.filter((lead) => {
    if (filter.email !== 'all' && lead.hasPublicEmail !== (filter.email === 'yes')) return false;
    if (filter.precheck !== 'all' && lead.precheck !== filter.precheck) return false;
    if (filter.product !== 'all' && lead.product !== filter.product) return false;
    if (terms.length === 0) return true;
    const text = haystack(lead);
    return terms.every((term) => text.includes(term));
  });
}

export const productOptions = (leads: readonly Lead[]): string[] => [...new Set(leads.map((lead) => lead.product))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
