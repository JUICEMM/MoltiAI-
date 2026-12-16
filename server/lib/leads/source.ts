// 找潛在客戶的資料來源（唯讀）。兩種模式：
// 1. Google 試算表：用服務帳戶 + 唯讀 scope 讀取，每次請求重新讀，所以每天作業更新試算表後重新整理就看得到。
// 2. 本機快照（只限非 Vercel 的本機環境）：讀 LEADS_SNAPSHOT_FILE 指向的 JSON，給本機驗證用，檔案不進 repo。
// 這個模組只做讀取：所有對外請求都經過 assertReadOnlyRequest，寫入型的 Google API 一律拒絕。

import { readFile, stat } from 'node:fs/promises';
import { importPKCS8, SignJWT } from 'jose';
import type { Env } from '../auth/config';
import type { Table } from '../../../src/leads/model';

export const SHEETS_READONLY_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
] as const;

export const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export interface LeadSourceConfig {
  leadsSpreadsheetId: string;
  leadsTab: string;
  crmSpreadsheetId: string | null;
  crmTab: string;
  poolTab: string;
}

export interface RawLeadData {
  kind: 'google-sheets' | 'snapshot';
  leads: Table;
  crm: Table | null;
  pool: Table | null;
  leadsUpdatedAt: string | null;
  crmUpdatedAt: string | null;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type LeadSourceMode =
  | { mode: 'sheets'; config: LeadSourceConfig; serviceAccount: { email: string; privateKey: string } }
  | { mode: 'snapshot'; file: string }
  | { mode: 'not-configured'; missing: string[] };

const nonEmpty = (v: string | undefined): string | null => (v && v.trim() ? v.trim() : null);

/** 只回傳環境變數「名稱」，不回傳值。 */
export function resolveLeadSource(env: Env): LeadSourceMode {
  const leadsSpreadsheetId = nonEmpty(env.LEADS_SPREADSHEET_ID);
  const saEmail = nonEmpty(env.LEADS_SHEETS_SA_EMAIL);
  const saKey = nonEmpty(env.LEADS_SHEETS_SA_PRIVATE_KEY);
  if (leadsSpreadsheetId && saEmail && saKey) {
    return {
      mode: 'sheets',
      serviceAccount: { email: saEmail, privateKey: saKey.replace(/\\n/g, '\n') },
      config: {
        leadsSpreadsheetId,
        leadsTab: nonEmpty(env.LEADS_SHEET_TAB) ?? '潛在客戶',
        crmSpreadsheetId: nonEmpty(env.CRM_SPREADSHEET_ID),
        crmTab: nonEmpty(env.CRM_SALES_TAB) ?? '銷售追蹤',
        poolTab: nonEmpty(env.CRM_POOL_TAB) ?? '開發研究池｜待審',
      },
    };
  }
  const snapshot = nonEmpty(env.LEADS_SNAPSHOT_FILE);
  // 快照只給本機驗證：任何 Vercel 環境（正式站與 Preview）都不使用，Preview 也只能讀試算表。
  if (snapshot && !env.VERCEL && !env.VERCEL_ENV) return { mode: 'snapshot', file: snapshot };
  const missing: string[] = [];
  if (!leadsSpreadsheetId) missing.push('LEADS_SPREADSHEET_ID');
  if (!saEmail) missing.push('LEADS_SHEETS_SA_EMAIL');
  if (!saKey) missing.push('LEADS_SHEETS_SA_PRIVATE_KEY');
  return { mode: 'not-configured', missing };
}

/** 唯讀守門：只允許 GET 試算表數值與雲端硬碟檔案修改時間，以及向 OAuth 換取存取權杖。 */
export function assertReadOnlyRequest(url: string, method = 'GET'): void {
  const m = method.toUpperCase();
  const u = new URL(url);
  if (m === 'POST' && url === TOKEN_URL) return;
  if (m === 'GET' && u.origin === 'https://sheets.googleapis.com' && /^\/v4\/spreadsheets\/[A-Za-z0-9_-]+\/values:batchGet$/.test(u.pathname)) return;
  if (m === 'GET' && u.origin === 'https://www.googleapis.com' && /^\/drive\/v3\/files\/[A-Za-z0-9_-]+$/.test(u.pathname) && u.searchParams.get('fields') === 'modifiedTime') return;
  throw new Error('leads source: blocked non-read-only request');
}

function readOnlyFetch(fetchImpl: FetchLike): FetchLike {
  return (url, init) => {
    assertReadOnlyRequest(url, init?.method ?? 'GET');
    return fetchImpl(url, init);
  };
}

let tokenCache: { key: string; token: string; expiresAt: number } | null = null;

export function resetLeadSourceCache(): void { tokenCache = null; }

async function accessToken(sa: { email: string; privateKey: string }, fetchImpl: FetchLike, now: Date): Promise<string> {
  const nowSec = Math.floor(now.getTime() / 1000);
  if (tokenCache && tokenCache.key === sa.email && tokenCache.expiresAt - 60 > nowSec) return tokenCache.token;
  const key = await importPKCS8(sa.privateKey, 'RS256');
  const assertion = await new SignJWT({ scope: SHEETS_READONLY_SCOPES.join(' ') })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(sa.email)
    .setAudience(TOKEN_URL)
    .setIssuedAt(nowSec)
    .setExpirationTime(nowSec + 3600)
    .sign(key);
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  });
  if (!res.ok) throw new Error(`leads source: token request failed (HTTP ${res.status})`);
  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new Error('leads source: token response had no access_token');
  tokenCache = { key: sa.email, token: body.access_token, expiresAt: nowSec + (body.expires_in ?? 3600) };
  return body.access_token;
}

const quoteTab = (tab: string) => `'${tab.replace(/'/g, "''")}'`;

async function batchGet(id: string, ranges: string[], token: string, fetchImpl: FetchLike): Promise<Table[]> {
  const params = new URLSearchParams({ majorDimension: 'ROWS', valueRenderOption: 'FORMATTED_VALUE' });
  for (const range of ranges) params.append('ranges', range);
  const res = await fetchImpl(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}/values:batchGet?${params}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`leads source: sheets read failed (HTTP ${res.status})`);
  const body = (await res.json()) as { valueRanges?: { values?: unknown[][] }[] };
  return ranges.map((_, i) => (body.valueRanges?.[i]?.values ?? []).map((row) => row.map((cell) => (cell == null ? '' : String(cell)))));
}

async function modifiedTime(id: string, token: string, fetchImpl: FetchLike): Promise<string | null> {
  try {
    const res = await fetchImpl(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=modifiedTime&supportsAllDrives=true`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { modifiedTime?: string };
    return typeof body.modifiedTime === 'string' ? body.modifiedTime : null;
  } catch {
    return null;
  }
}

export async function readFromSheets(mode: Extract<LeadSourceMode, { mode: 'sheets' }>, deps: { fetch?: FetchLike; now?: Date } = {}): Promise<RawLeadData> {
  const fetchImpl = readOnlyFetch(deps.fetch ?? ((url, init) => fetch(url, init)));
  const { config } = mode;
  const token = await accessToken(mode.serviceAccount, fetchImpl, deps.now ?? new Date());
  const crmId = config.crmSpreadsheetId;
  const [leadTables, crmTables, leadsUpdatedAt, crmUpdatedAt] = await Promise.all([
    batchGet(config.leadsSpreadsheetId, [quoteTab(config.leadsTab)], token, fetchImpl),
    crmId ? batchGet(crmId, [quoteTab(config.crmTab), quoteTab(config.poolTab)], token, fetchImpl).catch(() => null) : Promise.resolve(null),
    modifiedTime(config.leadsSpreadsheetId, token, fetchImpl),
    crmId ? modifiedTime(crmId, token, fetchImpl) : Promise.resolve(null),
  ]);
  return { kind: 'google-sheets', leads: leadTables[0], crm: crmTables?.[0] ?? null, pool: crmTables?.[1] ?? null, leadsUpdatedAt, crmUpdatedAt };
}

const isTable = (value: unknown): value is Table => Array.isArray(value) && value.every((row) => Array.isArray(row));

/** 快照格式：{ generatedAt?, crmGeneratedAt?, leads: string[][], crm?: string[][], pool?: string[][] }，每次請求重新讀檔。 */
export async function readFromSnapshot(file: string): Promise<RawLeadData> {
  const [text, info] = await Promise.all([readFile(file, 'utf8'), stat(file)]);
  const body = JSON.parse(text) as { generatedAt?: unknown; crmGeneratedAt?: unknown; leads?: unknown; crm?: unknown; pool?: unknown };
  if (!isTable(body.leads)) throw new Error('leads source: snapshot has no leads table');
  const updated = typeof body.generatedAt === 'string' ? body.generatedAt : info.mtime.toISOString();
  return {
    kind: 'snapshot',
    leads: body.leads,
    crm: isTable(body.crm) ? body.crm : null,
    pool: isTable(body.pool) ? body.pool : null,
    leadsUpdatedAt: updated,
    crmUpdatedAt: isTable(body.crm) ? (typeof body.crmGeneratedAt === 'string' ? body.crmGeneratedAt : updated) : null,
  };
}
