// Gmail 連接（只給 Michael 本人用）：建立草稿、檢查是否已寄過、按下確認後寄出草稿。
// 存取權杖只放在加密的 httpOnly cookie（最長 1 小時，不存資料庫、不記錄、不回傳給前端）。
// 本機測試可用 GMAIL_API_BASE 指到本機假 Gmail；在 Vercel 上一律忽略，只連 gmail.googleapis.com。

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Env, GoogleOAuthConfig } from '../auth/config';
import { randomToken, sha256Base64Url, signPayload, verifyPayload } from '../auth/crypto';
import { GOOGLE_AUTH_ENDPOINT, GOOGLE_TOKEN_ENDPOINT } from '../auth/google';

export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.readonly',
] as const;
export const GMAIL_TOKEN_COOKIE = '__Host-molti_gmail';
export const GMAIL_TX_COOKIE = '__Host-molti_gmail_tx';
const TX_PURPOSE = 'gmail-oauth-tx';
const TOKEN_PURPOSE = 'gmail-access-token';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const isLocalHttp = (v: string): boolean => /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(v);

/** Gmail API 根網址。只有非 Vercel、且指向本機時才接受覆寫（給本機假 Gmail 測試）。 */
export function gmailApiBase(env: Env): string {
  const override = env.GMAIL_API_BASE?.trim();
  if (override && !env.VERCEL && isLocalHttp(override)) return override;
  return 'https://gmail.googleapis.com';
}

/** 本機測試用的假權杖：只在非 Vercel 且 Gmail 指向本機假伺服器時有效。 */
export function devAccessToken(env: Env): string | null {
  const t = env.GMAIL_DEV_ACCESS_TOKEN?.trim();
  return t && !env.VERCEL && gmailApiBase(env) !== 'https://gmail.googleapis.com' ? t : null;
}

const keyFrom = (secret: string): Buffer => createHash('sha256').update('molti-gmail-token\n' + secret, 'utf8').digest();

export function sealToken(payload: { accessToken: string; email: string; exp: number }, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(secret), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify({ ...payload, p: TOKEN_PURPOSE }), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
}

export function openToken(value: string | undefined, secret: string, now = new Date()): { accessToken: string; email: string; exp: number } | null {
  if (!value) return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  try {
    const [iv, tag, data] = parts.map((p) => Buffer.from(p, 'base64url')) as [Buffer, Buffer, Buffer];
    const decipher = createDecipheriv('aes-256-gcm', keyFrom(secret), iv);
    decipher.setAuthTag(tag);
    const json = JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')) as Record<string, unknown>;
    if (json.p !== TOKEN_PURPOSE || typeof json.accessToken !== 'string' || typeof json.email !== 'string' || typeof json.exp !== 'number') return null;
    if (json.exp <= Math.floor(now.getTime() / 1000)) return null;
    return { accessToken: json.accessToken, email: json.email, exp: json.exp };
  } catch {
    return null;
  }
}

export function gmailRedirectUri(env: Env, requestOrigin: string): string {
  return env.GMAIL_OAUTH_REDIRECT_URI?.trim() || requestOrigin + '/api/v2/gmail/callback';
}

export function createGmailAuthStart(google: GoogleOAuthConfig, redirectUri: string, secret: string, loginHint: string, now = new Date()) {
  const tx = { state: randomToken(), verifier: randomToken(48), email: loginHint, exp: Math.floor(now.getTime() / 1000) + 600 };
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.search = new URLSearchParams({
    client_id: google.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GMAIL_SCOPES.join(' '),
    state: tx.state,
    code_challenge: sha256Base64Url(tx.verifier),
    code_challenge_method: 'S256',
    login_hint: loginHint,
    include_granted_scopes: 'true',
    prompt: 'consent',
  }).toString();
  return { redirectUrl: url.toString(), txCookieValue: signPayload(tx, secret, TX_PURPOSE) };
}

export function readGmailTx(value: string | undefined, secret: string, now = new Date()): { state: string; verifier: string; email: string } | null {
  if (!value) return null;
  const p = verifyPayload(value, secret, TX_PURPOSE);
  if (!p || typeof p.state !== 'string' || typeof p.verifier !== 'string' || typeof p.email !== 'string' || typeof p.exp !== 'number') return null;
  if (p.exp <= Math.floor(now.getTime() / 1000)) return null;
  return { state: p.state, verifier: p.verifier, email: p.email };
}

export async function exchangeGmailCode(code: string, verifier: string, google: GoogleOAuthConfig, redirectUri: string, fetchImpl: FetchLike = fetch): Promise<{ accessToken: string; expiresIn: number; scope: string }> {
  const res = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ code, client_id: google.clientId, client_secret: google.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error('gmail_token_exchange_failed:' + res.status);
  const body = (await res.json()) as Record<string, unknown>;
  if (typeof body.access_token !== 'string') throw new Error('gmail_token_exchange_failed:no_token');
  return { accessToken: body.access_token, expiresIn: typeof body.expires_in === 'number' ? body.expires_in : 3600, scope: typeof body.scope === 'string' ? body.scope : '' };
}

// ---- Gmail API ----

const encodeHeader = (v: string): string => (/^[\x20-\x7e]*$/.test(v) ? v : '=?UTF-8?B?' + Buffer.from(v, 'utf8').toString('base64') + '?=');

export function buildMime(from: string, to: string, subject: string, body: string): string {
  if (/[\r\n]/.test(to) || /[\r\n]/.test(subject) || /[\r\n]/.test(from)) throw new Error('invalid_header');
  const b64 = Buffer.from(body, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  return ['From: ' + from, 'To: ' + to, 'Subject: ' + encodeHeader(subject), 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64].join('\r\n');
}

export class GmailClient {
  constructor(private readonly base: string, private readonly token: string, private readonly fetchImpl: FetchLike = fetch) {}

  private async call(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(this.base + path, {
      ...init,
      headers: { authorization: 'Bearer ' + this.token, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new GmailError(res.status);
    return (await res.json().catch(() => ({}))) as Record<string, unknown>;
  }

  /** 這個收件人：是否已寄過（寄件備份）、草稿匣裡寄給它的草稿 ID。查不到就丟錯，由呼叫端 HOLD。 */
  async contactState(to: string): Promise<{ sent: boolean; draftIds: string[] }> {
    const q = encodeURIComponent('to:' + to);
    const sent = await this.call('/gmail/v1/users/me/messages?maxResults=1&q=' + q + '%20in%3Asent');
    const drafts = await this.call('/gmail/v1/users/me/drafts?maxResults=20&q=' + q);
    const ids = Array.isArray(drafts.drafts) ? (drafts.drafts as { id?: unknown }[]).map((d) => d.id).filter((id): id is string => typeof id === 'string') : [];
    return { sent: Array.isArray(sent.messages) && sent.messages.length > 0, draftIds: ids };
  }

  async createDraft(mime: string): Promise<{ draftId: string; messageId: string | null }> {
    const raw = Buffer.from(mime, 'utf8').toString('base64url');
    const r = await this.call('/gmail/v1/users/me/drafts', { method: 'POST', body: JSON.stringify({ message: { raw } }) });
    const msg = r.message as Record<string, unknown> | undefined;
    if (typeof r.id !== 'string') throw new GmailError(502);
    return { draftId: r.id, messageId: typeof msg?.id === 'string' ? msg.id : null };
  }

  async sendDraft(draftId: string): Promise<{ messageId: string | null; threadId: string | null }> {
    const r = await this.call('/gmail/v1/users/me/drafts/send', { method: 'POST', body: JSON.stringify({ id: draftId }) });
    return { messageId: typeof r.id === 'string' ? r.id : null, threadId: typeof r.threadId === 'string' ? r.threadId : null };
  }
}

export class GmailError extends Error {
  constructor(readonly status: number) { super('gmail_error:' + status); }
}
