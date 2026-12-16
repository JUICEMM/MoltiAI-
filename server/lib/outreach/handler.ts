// 開發信：Gmail 連接、依產品建立草稿、一鍵全部寄出。
// 兩個按鈕各自獨立：
// - 「放到草稿」：把這個產品合格名單的客製化信放進 Gmail 草稿匣，不寄。
// - 「一鍵全部寄出」：他本人在確認框按「確定寄出」後才寄。沒按過「放到草稿」也可以寄：
//   先看確認內容（不建立任何東西），確認後需要的草稿才建立，再寄出這個產品這批。
// 安全規則：
// - 只接受登入的使用者（AUTH_ALLOWLIST，預設只有 michael@moltiai.com），而且 Gmail 帳號必須和登入帳號相同。
// - 寫入一律要同源（中介層檢查 Origin）。信件內容一律由伺服器重新讀名單後產生，不接受前端送來的收件人或內文。
// - 已寄過、已有（不是本頁建立的）草稿、CRM 有紀錄、RemotePC、沒有公開商務 Email、寄信前檢查未過的一律不放。
// - 寄出只寄「確認框顯示過」且有簽章的那批（產品、封數、主旨都簽在 token 裡）；確認後名單變了就不寄。

import type { Principal } from '../auth/authorize';
import { readAuthConfig, type Env } from '../auth/config';
import { clearCookie, parseCookies, serializeCookie } from '../auth/cookies';
import { safeEqual, signPayload, verifyPayload } from '../auth/crypto';
import { errorResponse, jsonResponse } from '../http';
import { loadLeadList, type LeadsDeps } from '../leads/handler';
import { buildBatch, outreachProducts, PRODUCT_TEMPLATES } from '../../../src/outreach/model';
import {
  buildMime, createGmailAuthStart, devAccessToken, exchangeGmailCode, GMAIL_TOKEN_COOKIE, GMAIL_TX_COOKIE, GmailClient, GmailError,
  gmailApiBase, gmailRedirectUri, openToken, readGmailTx, sealToken, type FetchLike,
} from './gmail';

const BATCH_PURPOSE = 'outreach-batch';
const PLAN_PURPOSE = 'outreach-send-plan';
const BATCH_TTL_SECONDS = 6 * 60 * 60;
const PLAN_TTL_SECONDS = 30 * 60;
/** 一次最多建立／寄出幾封（每日上限 100 的保護）。 */
export const MAX_BATCH = 100;

export interface OutreachDeps extends LeadsDeps {
  fetch?: FetchLike;
  now?: Date;
}

interface MailItem { leadId: string; to: string; subject: string; body: string }
interface Created { leadId: string; to: string; subject: string; draftId: string }
type Skipped = { leadId: string; reason: string };

const userOf = (principal: Principal | null | undefined): string | null => (principal && principal.kind === 'user' ? principal.email : null);
const nowSec = (deps: OutreachDeps): number => Math.floor((deps.now ?? new Date()).getTime() / 1000);

function gmailFor(request: Request, env: Env, email: string, deps: OutreachDeps): GmailClient | null {
  const dev = devAccessToken(env);
  if (dev) return new GmailClient(gmailApiBase(env), dev, deps.fetch);
  const secret = readAuthConfig(env).sessionSecret;
  if (!secret) return null;
  const token = openToken(parseCookies(request.headers.get('cookie')).get(GMAIL_TOKEN_COOKIE), secret, deps.now);
  if (!token || token.email !== email) return null;
  return new GmailClient(gmailApiBase(env), token.accessToken, deps.fetch);
}

/** GET /api/v2/outreach/status：Gmail 是否已連接、可選產品。 */
export function handleOutreachStatus(request: Request, principal: Principal | null | undefined, env: Env, deps: OutreachDeps = {}): Response {
  const email = userOf(principal);
  if (!email) return errorResponse(403, 'forbidden', '請用授權帳號登入。');
  return jsonResponse(200, {
    ok: true,
    data: {
      gmailConnected: gmailFor(request, env, email, deps) !== null,
      gmailMode: devAccessToken(env) ? 'local-test' : 'gmail',
      products: PRODUCT_TEMPLATES.map((t) => t.name),
      maxBatch: MAX_BATCH,
    },
  });
}

/** GET /api/v2/gmail/connect：導去 Google 授權 Gmail（建立草稿、讀寄件備份查重、寄出草稿）。 */
export function handleGmailConnect(request: Request, principal: Principal | null | undefined, env: Env): Response {
  const email = userOf(principal);
  if (!email) return errorResponse(403, 'forbidden', '請先登入。');
  const config = readAuthConfig(env);
  if (!config.google || !config.sessionSecret) return errorResponse(503, 'gmail_not_configured', '伺服器還沒設定 Google 登入，無法連接 Gmail。');
  const start = createGmailAuthStart(config.google, gmailRedirectUri(env, new URL(request.url).origin), config.sessionSecret, email);
  const headers = new Headers({ location: start.redirectUrl, 'cache-control': 'no-store' });
  headers.append('set-cookie', serializeCookie(GMAIL_TX_COOKIE, start.txCookieValue, 600));
  return new Response(null, { status: 302, headers });
}

/** GET /api/v2/gmail/callback：換權杖，確認 Gmail 帳號就是登入帳號，存進加密 cookie 後回看板。 */
export async function handleGmailCallback(request: Request, principal: Principal | null | undefined, env: Env, deps: OutreachDeps = {}): Promise<Response> {
  const email = userOf(principal);
  const config = readAuthConfig(env);
  const clear = { 'set-cookie': clearCookie(GMAIL_TX_COOKIE) };
  if (!email) return errorResponse(403, 'forbidden', '請先登入。', clear);
  if (!config.google || !config.sessionSecret) return errorResponse(503, 'gmail_not_configured', '伺服器還沒設定 Google 登入。', clear);
  const url = new URL(request.url);
  const tx = readGmailTx(parseCookies(request.headers.get('cookie')).get(GMAIL_TX_COOKIE), config.sessionSecret, deps.now);
  const state = url.searchParams.get('state') ?? '';
  const code = url.searchParams.get('code');
  if (!tx || !code || !safeEqual(state, tx.state) || tx.email !== email) return errorResponse(400, 'gmail_oauth_invalid', 'Gmail 授權已過期或無效，請回看板重新按「連接 Gmail」。', clear);
  let token;
  try {
    token = await exchangeGmailCode(code, tx.verifier, config.google, gmailRedirectUri(env, url.origin), deps.fetch);
  } catch {
    return errorResponse(502, 'gmail_oauth_failed', 'Gmail 授權交換失敗，請重試。', clear);
  }
  if (!token.scope.includes('gmail.compose')) return errorResponse(403, 'gmail_scope_missing', 'Google 沒有給建立草稿的權限，請重新授權並勾選 Gmail。', clear);
  try {
    const res = await (deps.fetch ?? fetch)(gmailApiBase(env) + '/gmail/v1/users/me/profile', { headers: { authorization: 'Bearer ' + token.accessToken }, signal: AbortSignal.timeout(10_000) });
    const profile = (await res.json()) as { emailAddress?: string };
    if (!res.ok || (profile.emailAddress ?? '').toLowerCase() !== email) return errorResponse(403, 'gmail_account_mismatch', '授權的 Gmail 不是登入的帳號，請用 ' + email + ' 授權。', clear);
  } catch {
    return errorResponse(502, 'gmail_profile_failed', '無法確認 Gmail 帳號，請重試。', clear);
  }
  const exp = nowSec(deps) + Math.min(token.expiresIn, 3600) - 60;
  const headers = new Headers({ location: '/board?gmail=connected', 'cache-control': 'no-store' });
  headers.append('set-cookie', clearCookie(GMAIL_TX_COOKIE));
  headers.append('set-cookie', serializeCookie(GMAIL_TOKEN_COOKIE, sealToken({ accessToken: token.accessToken, email, exp }, config.sessionSecret), exp - nowSec(deps)));
  return new Response(null, { status: 302, headers });
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const v: unknown = await request.json();
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

type Ready =
  | { ok: true; email: string; secret: string; product: string; emails: MailItem[]; held: Skipped[]; gmail: GmailClient }
  | { ok: false; response: Response };

/** 共同前置：登入、產品、名單、Gmail 連接。 */
async function prepare(request: Request, principal: Principal | null | undefined, env: Env, deps: OutreachDeps): Promise<Ready & { body?: Record<string, unknown> | null }> {
  const email = userOf(principal);
  if (!email) return { ok: false, response: errorResponse(403, 'forbidden', '請用授權帳號登入。') };
  if (request.method !== 'POST') return { ok: false, response: errorResponse(405, 'method_not_allowed', '只接受 POST。', { allow: 'POST' }) };
  const secret = readAuthConfig(env).sessionSecret;
  if (!secret) return { ok: false, response: errorResponse(503, 'auth_not_configured', '伺服器缺少 SESSION_SECRET。') };
  const body = await readJson(request);
  const product = typeof body?.product === 'string' ? body.product : '';
  const loaded = await loadLeadList(env, deps);
  if (!loaded.ok) return { ok: false, response: errorResponse(loaded.status, loaded.code, loaded.message) };
  if (!outreachProducts(loaded.leads).includes(product)) return { ok: false, response: errorResponse(400, 'unknown_product', '請先選一個產品。') };
  const gmail = gmailFor(request, env, email, deps);
  if (!gmail) return { ok: false, response: errorResponse(409, 'gmail_not_connected', 'Gmail 還沒連接或授權已過期（最長 1 小時），請先按「連接 Gmail」。') };
  const { emails, held } = buildBatch(loaded.leads, product);
  return { ok: true, email, secret, product, emails, held: held.map((h) => ({ leadId: h.leadId, reason: h.reason })), gmail, body };
}

/** 讀出「放到草稿」建的那批草稿 ID（只認本人、同產品、未過期的簽章）。 */
function batchDraftIds(token: unknown, secret: string, email: string, product: string, deps: OutreachDeps): string[] {
  if (typeof token !== 'string') return [];
  const p = verifyPayload(token, secret, BATCH_PURPOSE);
  if (!p || p.email !== email || p.product !== product || !Array.isArray(p.drafts) || typeof p.exp !== 'number' || p.exp <= nowSec(deps)) return [];
  return p.drafts.filter((d): d is string => typeof d === 'string');
}

const holdReason = (error: unknown, fallback: string): string => (error instanceof GmailError && error.status === 401 ? 'Gmail 授權已過期' : fallback);
const is401 = (error: unknown): boolean => error instanceof GmailError && error.status === 401;

/** POST /api/v2/outreach/drafts {product}：把這個產品合格名單的客製化信放進 Gmail 草稿匣。不寄出。 */
export async function handleCreateDrafts(request: Request, principal: Principal | null | undefined, env: Env, deps: OutreachDeps = {}): Promise<Response> {
  const r = await prepare(request, principal, env, deps);
  if (!r.ok) return r.response;
  const created: Created[] = [];
  const skipped = [...r.held];
  for (const mail of r.emails.slice(0, MAX_BATCH)) {
    try {
      const prior = await r.gmail.contactState(mail.to);
      if (prior.sent) { skipped.push({ leadId: mail.leadId, reason: 'Gmail 寄件備份已有寄給這個信箱的信' }); continue; }
      if (prior.draftIds.length > 0) { skipped.push({ leadId: mail.leadId, reason: '草稿匣已有寄給這個信箱的草稿' }); continue; }
      const draft = await r.gmail.createDraft(buildMime(r.email, mail.to, mail.subject, mail.body));
      created.push({ leadId: mail.leadId, to: mail.to, subject: mail.subject, draftId: draft.draftId });
    } catch (error) {
      // 查重或建立失敗：這封先不建（HOLD），也不重試，避免重複草稿。
      skipped.push({ leadId: mail.leadId, reason: holdReason(error, 'Gmail 查重或建立失敗，先保留不建') });
      if (is401(error)) break;
    }
  }
  for (const mail of r.emails.slice(MAX_BATCH)) skipped.push({ leadId: mail.leadId, reason: '超過單批上限 ' + MAX_BATCH + ' 封' });
  const batchToken = created.length > 0 ? signPayload({ product: r.product, email: r.email, drafts: created.map((c) => c.draftId), exp: nowSec(deps) + BATCH_TTL_SECONDS }, r.secret, BATCH_PURPOSE) : null;
  return jsonResponse(200, { ok: true, data: { product: r.product, created, skipped, batchToken } });
}

type PlanItem = { leadId: string; subject: string; draftId: string | null; mail: MailItem };

/**
 * 算出「一鍵全部寄出」會寄哪些：
 * - 本頁「放到草稿」建的草稿（batchToken 裡的）而且還在草稿匣：寄這封草稿。
 * - 其他合格者：沒寄過、草稿匣也沒有寄給它的草稿，才列入（確認後才建立草稿）。
 */
async function buildPlan(r: Extract<Ready, { ok: true }>, ownDrafts: string[]): Promise<{ items: PlanItem[]; skipped: Skipped[] } | { error: unknown }> {
  const items: PlanItem[] = [];
  const skipped = [...r.held];
  const own = new Set(ownDrafts);
  for (const mail of r.emails.slice(0, MAX_BATCH)) {
    try {
      const prior = await r.gmail.contactState(mail.to);
      if (prior.sent) { skipped.push({ leadId: mail.leadId, reason: 'Gmail 寄件備份已有寄給這個信箱的信' }); continue; }
      const mine = prior.draftIds.find((id) => own.has(id));
      if (mine) { items.push({ leadId: mail.leadId, subject: mail.subject, draftId: mine, mail }); continue; }
      if (prior.draftIds.length > 0) { skipped.push({ leadId: mail.leadId, reason: '草稿匣已有寄給這個信箱的草稿（不是本頁建立的），不重寄' }); continue; }
      items.push({ leadId: mail.leadId, subject: mail.subject, draftId: null, mail });
    } catch (error) {
      return { error };
    }
  }
  for (const mail of r.emails.slice(MAX_BATCH)) skipped.push({ leadId: mail.leadId, reason: '超過單批上限 ' + MAX_BATCH + ' 封' });
  return { items, skipped };
}

const planKey = (items: { leadId: string; draftId: string | null }[]): string => items.map((i) => i.leadId + ':' + (i.draftId ?? '')).join('|');

/** POST /api/v2/outreach/send-preview {product, batchToken?}：只查、不建、不寄。回傳確認框要顯示的產品、封數、主旨。 */
export async function handleSendPreview(request: Request, principal: Principal | null | undefined, env: Env, deps: OutreachDeps = {}): Promise<Response> {
  const r = await prepare(request, principal, env, deps);
  if (!r.ok) return r.response;
  const plan = await buildPlan(r, batchDraftIds(r.body?.batchToken, r.secret, r.email, r.product, deps));
  if ('error' in plan) return errorResponse(502, 'gmail_check_failed', '查 Gmail 寄件備份或草稿匣失敗，這次沒有寄出任何信。');
  const planToken = plan.items.length > 0
    ? signPayload({ product: r.product, email: r.email, key: planKey(plan.items), items: plan.items.map((i) => ({ leadId: i.leadId, draftId: i.draftId })), exp: nowSec(deps) + PLAN_TTL_SECONDS }, r.secret, PLAN_PURPOSE)
    : null;
  return jsonResponse(200, { ok: true, data: { product: r.product, items: plan.items.map((i) => ({ leadId: i.leadId, subject: i.subject, alreadyDraft: i.draftId !== null })), skipped: plan.skipped, planToken } });
}

/** POST /api/v2/outreach/send {product, planToken, confirmed: true}：他在確認框按「確定寄出」後，建立需要的草稿並寄出這批。 */
export async function handleSendBatch(request: Request, principal: Principal | null | undefined, env: Env, deps: OutreachDeps = {}): Promise<Response> {
  const r = await prepare(request, principal, env, deps);
  if (!r.ok) return r.response;
  if (r.body?.confirmed !== true) return errorResponse(400, 'not_confirmed', '沒有在確認框按「確定寄出」，這次沒有寄出任何信。');
  const plan = typeof r.body?.planToken === 'string' ? verifyPayload(r.body.planToken, r.secret, PLAN_PURPOSE) : null;
  if (!plan || plan.email !== r.email || plan.product !== r.product || typeof plan.key !== 'string' || !Array.isArray(plan.items) || typeof plan.exp !== 'number' || plan.exp <= nowSec(deps)) {
    return errorResponse(400, 'invalid_plan', '確認內容已過期或無效，請重新按「一鍵全部寄出」。這次沒有寄出任何信。');
  }
  const confirmed = plan.items.filter((i): i is { leadId: string; draftId: string | null } => !!i && typeof i === 'object' && typeof (i as { leadId?: unknown }).leadId === 'string');
  // 確認後重新查一次：只寄確認框顯示過的，而且現在仍然合格的。
  const ownNow = confirmed.map((i) => i.draftId).filter((d): d is string => typeof d === 'string');
  const current = await buildPlan(r, ownNow);
  if ('error' in current) return errorResponse(502, 'gmail_check_failed', '查 Gmail 失敗，這次沒有寄出任何信。');
  const confirmedIds = new Set(confirmed.map((i) => i.leadId));
  const toSend = current.items.filter((i) => confirmedIds.has(i.leadId));
  const skipped = [...current.skipped, ...confirmed.filter((c) => !current.items.some((i) => i.leadId === c.leadId)).map((c) => ({ leadId: c.leadId, reason: '確認後狀態改變（已寄過或已有草稿），這封不寄' }))];

  const sent: { leadId: string; subject: string; draftId: string; messageId: string | null }[] = [];
  const failed: { leadId: string; subject: string; reason: string }[] = [];
  for (const item of toSend) {
    let draftId = item.draftId;
    if (!draftId) {
      try {
        draftId = (await r.gmail.createDraft(buildMime(r.email, item.mail.to, item.mail.subject, item.mail.body))).draftId;
      } catch (error) {
        failed.push({ leadId: item.leadId, subject: item.subject, reason: holdReason(error, '建立草稿失敗，這封沒有寄出') });
        break;
      }
    }
    try {
      const s = await r.gmail.sendDraft(draftId);
      sent.push({ leadId: item.leadId, subject: item.subject, draftId, messageId: s.messageId });
    } catch (error) {
      // 一封失敗就停：結果不明的不重寄，剩下的留在草稿匣。
      failed.push({ leadId: item.leadId, subject: item.subject, reason: error instanceof GmailError && error.status === 404 ? '草稿已不存在（可能已手動寄出或刪除）' : '寄出失敗或結果不明，已停止，剩下的留在草稿匣' });
      if (!(error instanceof GmailError && error.status === 404)) break;
    }
  }
  return jsonResponse(200, { ok: true, data: { product: r.product, requested: toSend.length, sent, failed, skipped } });
}
