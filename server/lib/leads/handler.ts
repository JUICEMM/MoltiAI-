// GET /api/v2/leads：找潛在客戶頁的唯讀資料。全域中介層已先驗證登入；這裡再確認是登入的使用者。
// 不寄信、不建立草稿、不寫入 CRM 或任何試算表。

import type { Principal } from '../auth/authorize';
import type { Env } from '../auth/config';
import { errorResponse, jsonResponse } from '../http';
import { buildLeads, summarizeCrm, tableToRecords, type LeadsPayload } from '../../../src/leads/model';
import { readFromSheets, readFromSnapshot, resolveLeadSource, type FetchLike, type RawLeadData } from './source';

export interface LeadsDeps {
  fetch?: FetchLike;
  now?: Date;
  read?: (env: Env) => Promise<RawLeadData | { missing: string[] }>;
  /** 這次請求的 Vercel OIDC 權杖（x-vercel-oidc-token 標頭）；沒有時改用 VERCEL_OIDC_TOKEN 環境變數。 */
  oidcToken?: string | null;
}

export async function defaultRead(env: Env, deps: LeadsDeps): Promise<RawLeadData | { missing: string[] }> {
  const source = resolveLeadSource(env);
  if (source.mode === 'sheets') return readFromSheets(source, deps);
  if (source.mode === 'sheets-wif') return readFromSheets(source, { ...deps, oidcToken: deps.oidcToken || env.VERCEL_OIDC_TOKEN || null });
  if (source.mode === 'snapshot') return readFromSnapshot(source.file);
  return { missing: source.missing };
}

/** 只保留 leads source 模組自己的錯誤訊息；其他錯誤只記類型名稱。 */
export function safeLeadError(error: unknown): string {
  if (error instanceof Error && error.message.startsWith('leads source:')) return error.message.slice(0, 160);
  return error instanceof Error ? error.name : 'unknown';
}

export async function handleLeads(method: string, principal: Principal | null | undefined, env: Env, deps: LeadsDeps = {}): Promise<Response> {
  if (method !== 'GET' && method !== 'HEAD') return errorResponse(405, 'method_not_allowed', '此頁面為唯讀，只接受 GET。', { allow: 'GET' });
  if (!principal || principal.kind !== 'user') return errorResponse(403, 'forbidden', '請用授權帳號登入後再查看。');
  let raw: RawLeadData | { missing: string[] };
  try {
    raw = await (deps.read ? deps.read(env) : defaultRead(env, deps));
  } catch (error) {
    // 只記錄錯誤原因（來源模組的訊息只含階段與 HTTP 狀態碼，不含權杖或客戶資料），方便線上排查。
    console.error('[leads] source error:', safeLeadError(error), 'oidcHeader=' + Boolean(deps.oidcToken), 'vercelEnv=' + String(env.VERCEL_ENV ?? ''));
    return errorResponse(502, 'leads_source_error', '讀取潛在客戶資料失敗，請稍後重新整理。');
  }
  if ('missing' in raw) {
    return errorResponse(503, 'leads_source_not_configured', `線上版還沒接上 Google 試算表（需要唯讀服務帳號），所以這裡不顯示任何名單，避免看到過期或假的資料。缺少的設定：${raw.missing.join(', ')}。`);
  }
  // 分頁名稱改掉或表頭被改，讀回來會沒有「單位」欄：這是讀取失敗，不能顯示成「0 家」。
  if (tableToRecords(raw.leads, ['單位']).length === 0) {
    return errorResponse(502, 'leads_source_error', '讀到的潛在客戶清單沒有「單位」欄或沒有資料，請確認試算表分頁與表頭。');
  }
  const payload: LeadsPayload = {
    readOnly: true,
    source: { kind: raw.kind, leadsUpdatedAt: raw.leadsUpdatedAt, crmUpdatedAt: raw.crmUpdatedAt, fetchedAt: (deps.now ?? new Date()).toISOString() },
    leads: buildLeads(raw.leads, raw.crm, raw.pool),
    crm: raw.crm ? summarizeCrm(raw.crm) : null,
  };
  return jsonResponse(200, { ok: true, data: payload });
}

/** 給開發信流程用：重新讀一次名單（伺服器端，不信任前端送來的客戶資料）。讀不到回錯誤訊息。 */
export async function loadLeadList(env: Env, deps: LeadsDeps = {}): Promise<{ ok: true; leads: ReturnType<typeof buildLeads> } | { ok: false; status: number; code: string; message: string }> {
  let raw: RawLeadData | { missing: string[] };
  try {
    raw = await (deps.read ? deps.read(env) : defaultRead(env, deps));
  } catch {
    return { ok: false, status: 502, code: 'leads_source_error', message: '讀取潛在客戶資料失敗，請稍後再試。' };
  }
  if ('missing' in raw) return { ok: false, status: 503, code: 'leads_source_not_configured', message: '線上版還沒接上潛在客戶試算表，缺少：' + raw.missing.join(', ') + '。' };
  if (tableToRecords(raw.leads, ['單位']).length === 0) return { ok: false, status: 502, code: 'leads_source_error', message: '讀到的潛在客戶清單沒有資料。' };
  return { ok: true, leads: buildLeads(raw.leads, raw.crm, raw.pool) };
}
