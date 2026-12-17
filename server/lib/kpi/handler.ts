// GET /api/v2/kpi：V2-M2 KPI 與 V2-M3 Pipeline 摘要（唯讀）。全域中介層已驗證登入。
// 只回傳計數與定義，不回傳任何客戶名稱、聯絡人或信箱。

import type { Principal } from '../auth/authorize';
import type { Env } from '../auth/config';
import { errorResponse, jsonResponse } from '../http';
import { computeKpis } from '../../../src/kpi/model';
import { defaultRead, safeLeadError, type LeadsDeps } from '../leads/handler';

export async function handleKpi(method: string, principal: Principal | null | undefined, env: Env, deps: LeadsDeps = {}): Promise<Response> {
  if (method !== 'GET' && method !== 'HEAD') return errorResponse(405, 'method_not_allowed', '只接受 GET。', { allow: 'GET' });
  if (!principal || principal.kind !== 'user') return errorResponse(403, 'forbidden', '請用授權帳號登入後再查看。');
  try {
    const raw = await (deps.read ? deps.read(env) : defaultRead(env, deps));
    if ('missing' in raw) return errorResponse(503, 'kpi_source_not_configured', '線上版還沒接上試算表，KPI 不顯示數字。缺少：' + raw.missing.join(', ') + '。');
    const now = deps.now ?? new Date();
    return jsonResponse(200, { ok: true, data: computeKpis({ leads: raw.leads, crm: raw.crm, now, leadsUpdatedAt: raw.leadsUpdatedAt, crmUpdatedAt: raw.crmUpdatedAt }) });
  } catch (error) {
    console.error('[kpi] source error:', safeLeadError(error));
    return errorResponse(502, 'kpi_source_error', '讀取試算表失敗，KPI 暫時不顯示數字，請稍後重新整理。');
  }
}
