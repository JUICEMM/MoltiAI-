// 找潛在客戶的資料來源（唯讀）。兩種模式：
// 1. Google 試算表：用服務帳戶 + 唯讀 scope 讀取，每次請求重新讀，所以每天作業更新試算表後重新整理就看得到。
//    1b. 無金鑰模式（Workload Identity Federation）：組織政策禁止建立服務帳戶金鑰時，
//        用 Vercel 每次請求附帶的 OIDC 權杖向 Google STS 換聯合權杖，再模擬同一個服務帳戶，只拿唯讀 scope 的存取權杖。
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
export const STS_URL = 'https://sts.googleapis.com/v1/token';
/** 聯合權杖只用來呼叫 IAM Credentials generateAccessToken（守門只放行這個網址）。 */
export const STS_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const SA_EMAIL_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;
const WIF_PROVIDER_RE = /^\/\/iam\.googleapis\.com\/projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]{4,32}\/providers\/[a-z0-9-]{4,32}$/;
const GENERATE_ACCESS_TOKEN_PATH_RE = /^\/v1\/projects\/-\/serviceAccounts\/([^/]+):generateAccessToken$/;

export const generateAccessTokenUrl = (email: string): string =>
  `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${email}:generateAccessToken`;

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
  | { mode: 'sheets-wif'; config: LeadSourceConfig; serviceAccount: { email: string }; workloadIdentityProvider: string }
  | { mode: 'snapshot'; file: string }
  | { mode: 'not-configured'; missing: string[] };

const nonEmpty = (v: string | undefined): string | null => (v && v.trim() ? v.trim() : null);

/** 只回傳環境變數「名稱」，不回傳值。 */
export function resolveLeadSource(env: Env): LeadSourceMode {
  const leadsSpreadsheetId = nonEmpty(env.LEADS_SPREADSHEET_ID);
  const saEmail = nonEmpty(env.LEADS_SHEETS_SA_EMAIL);
  const saKey = nonEmpty(env.LEADS_SHEETS_SA_PRIVATE_KEY);
  const wifProvider = nonEmpty(env.LEADS_GCP_WIF_PROVIDER);
  const config = (id: string): LeadSourceConfig => ({
    leadsSpreadsheetId: id,
    leadsTab: nonEmpty(env.LEADS_SHEET_TAB) ?? '潛在客戶',
    crmSpreadsheetId: nonEmpty(env.CRM_SPREADSHEET_ID),
    crmTab: nonEmpty(env.CRM_SALES_TAB) ?? '銷售追蹤',
    poolTab: nonEmpty(env.CRM_POOL_TAB) ?? '開發研究池｜待審',
  });
  if (leadsSpreadsheetId && saEmail && saKey) {
    return { mode: 'sheets', serviceAccount: { email: saEmail, privateKey: saKey.replace(/\\n/g, '\n') }, config: config(leadsSpreadsheetId) };
  }
  // 沒有金鑰時：有 Workload Identity 提供者就走無金鑰模式（OIDC 權杖在每次請求時才取得）。
  const wifValid = !!wifProvider && WIF_PROVIDER_RE.test(wifProvider) && !!saEmail && SA_EMAIL_RE.test(saEmail);
  if (leadsSpreadsheetId && saEmail && wifProvider && wifValid) {
    return { mode: 'sheets-wif', serviceAccount: { email: saEmail }, workloadIdentityProvider: wifProvider, config: config(leadsSpreadsheetId) };
  }
  const snapshot = nonEmpty(env.LEADS_SNAPSHOT_FILE);
  // 快照只給本機驗證：任何 Vercel 環境（正式站與 Preview）都不使用，Preview 也只能讀試算表。
  if (snapshot && !env.VERCEL && !env.VERCEL_ENV) return { mode: 'snapshot', file: snapshot };
  const missing: string[] = [];
  if (!leadsSpreadsheetId) missing.push('LEADS_SPREADSHEET_ID');
  if (!saEmail) missing.push('LEADS_SHEETS_SA_EMAIL');
  if (!saKey && !wifProvider) missing.push('LEADS_SHEETS_SA_PRIVATE_KEY（或無金鑰模式的 LEADS_GCP_WIF_PROVIDER）');
  else if (!saKey && wifProvider && !wifValid) missing.push(SA_EMAIL_RE.test(saEmail ?? '') ? 'LEADS_GCP_WIF_PROVIDER（格式不符）' : 'LEADS_SHEETS_SA_EMAIL（格式不符）');
  return { mode: 'not-configured', missing };
}

/**
 * 唯讀守門：只允許 GET 試算表數值與雲端硬碟檔案修改時間，以及換取存取權杖的三個端點：
 * OAuth token（金鑰模式）、STS token exchange 與 IAM Credentials generateAccessToken（無金鑰模式）。
 * 這三個端點只發權杖，不能寫入任何試算表；真正拿去讀表的權杖 scope 固定是 readonly。
 */
export function assertReadOnlyRequest(url: string, method = 'GET'): void {
  const m = method.toUpperCase();
  const u = new URL(url);
  if (m === 'POST' && url === TOKEN_URL) return;
  if (m === 'POST' && url === STS_URL) return;
  if (m === 'POST' && u.origin === 'https://iamcredentials.googleapis.com' && !u.search && !u.hash) {
    const email = GENERATE_ACCESS_TOKEN_PATH_RE.exec(u.pathname)?.[1];
    if (email && SA_EMAIL_RE.test(email) && url === generateAccessTokenUrl(email)) return;
  }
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
  const cacheKey = `key:${sa.email}`;
  if (tokenCache && tokenCache.key === cacheKey && tokenCache.expiresAt - 60 > nowSec) return tokenCache.token;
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
  tokenCache = { key: cacheKey, token: body.access_token, expiresAt: nowSec + (body.expires_in ?? 3600) };
  return body.access_token;
}

/**
 * 無金鑰模式：Vercel OIDC 權杖 → Google STS 聯合權杖 → 模擬服務帳戶取得唯讀存取權杖。
 * OIDC 權杖本身不快取（Vercel 文件要求每次重新取得）；只快取最後的唯讀存取權杖到過期前 60 秒。
 */
async function accessTokenViaWif(
  mode: Extract<LeadSourceMode, { mode: 'sheets-wif' }>,
  oidcToken: string | null | undefined,
  fetchImpl: FetchLike,
  now: Date,
): Promise<string> {
  const nowSec = Math.floor(now.getTime() / 1000);
  const cacheKey = `wif:${mode.workloadIdentityProvider}:${mode.serviceAccount.email}`;
  if (tokenCache && tokenCache.key === cacheKey && tokenCache.expiresAt - 60 > nowSec) return tokenCache.token;
  const subject = oidcToken?.trim();
  if (!subject) throw new Error('leads source: Vercel OIDC token is not available');
  const sts = await fetchImpl(STS_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      audience: mode.workloadIdentityProvider,
      scope: STS_SCOPE,
      requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
      subject_token: subject,
    }).toString(),
  });
  if (!sts.ok) throw new Error(`leads source: STS exchange failed (HTTP ${sts.status})`);
  const federated = ((await sts.json()) as { access_token?: string }).access_token;
  if (!federated) throw new Error('leads source: STS response had no access_token');
  const res = await fetchImpl(generateAccessTokenUrl(mode.serviceAccount.email), {
    method: 'POST',
    headers: { authorization: `Bearer ${federated}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ scope: [...SHEETS_READONLY_SCOPES], lifetime: '3600s' }),
  });
  if (!res.ok) throw new Error(`leads source: service account impersonation failed (HTTP ${res.status})`);
  const body = (await res.json()) as { accessToken?: string; expireTime?: string };
  if (!body.accessToken) throw new Error('leads source: impersonation response had no accessToken');
  const expireMs = body.expireTime ? Date.parse(body.expireTime) : NaN;
  const expiresAt = Number.isFinite(expireMs) ? Math.floor(expireMs / 1000) : nowSec + 3600;
  tokenCache = { key: cacheKey, token: body.accessToken, expiresAt };
  return body.accessToken;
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

export async function readFromSheets(
  mode: Extract<LeadSourceMode, { mode: 'sheets' | 'sheets-wif' }>,
  deps: { fetch?: FetchLike; now?: Date; oidcToken?: string | null } = {},
): Promise<RawLeadData> {
  const fetchImpl = readOnlyFetch(deps.fetch ?? ((url, init) => fetch(url, init)));
  const { config } = mode;
  const now = deps.now ?? new Date();
  const token = mode.mode === 'sheets'
    ? await accessToken(mode.serviceAccount, fetchImpl, now)
    : await accessTokenViaWif(mode, deps.oidcToken, fetchImpl, now);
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
