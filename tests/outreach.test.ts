import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import type { Lead } from '../src/leads/model';
import { buildBatch, buildEmail, eligibility, outreachProducts, templateFor } from '../src/outreach/model';
import { handleCreateDrafts, handleOutreachStatus, handleSendBatch, handleSendPreview } from '../server/lib/outreach/handler';
import { buildMime, gmailApiBase, openToken, sealToken } from '../server/lib/outreach/gmail';
import { AI_CONTACTS } from '../src/config/ai-contacts';

// 全部是合成資料（example.invalid），不連任何真實服務、不寄任何信。
const lead = (over: Partial<Lead>): Lead => ({
  id: '1', name: '測試甲公司', evidence: '官網公告需要大量掃描文件轉檔。另有說明。', plan: 'PDFelement 團隊版評估', product: 'PDFelement',
  timing: '本月', email: 'info@a.example.invalid', hasPublicEmail: true, precheck: 'yes', precheckNote: '', sendStatus: '尚未寄出',
  crmNote: '無', crmLive: null, inResearchPool: false, sourceUrl: 'https://a.example.invalid/news', sourceCheck: '', ...over,
});

describe('開發信範本與資格', () => {
  it('RemotePC 不進開發信，也不在下拉選單', () => {
    expect(templateFor('RemotePC')).toBeNull();
    expect(eligibility(lead({ product: 'RemotePC' })).ok).toBe(false);
    expect(outreachProducts([lead({ product: 'RemotePC' })])).not.toContain('RemotePC');
  });
  it('Filmora.TV 不會被當成 Filmora', () => {
    expect(templateFor('Filmora.TV')?.name).toBe('ReelMate／Filmora.TV');
    expect(templateFor('Filmora 商用')?.name).toBe('Filmora');
  });
  it('已聯絡過（CRM 有）、已寄、沒有公開 Email、檢查未過都不放', () => {
    expect(eligibility(lead({ crmLive: { company: 'x', stage: '已寄出', crmClass: '已寄出等待回覆' } })).ok).toBe(false);
    expect(eligibility(lead({ sendStatus: '已寄出 12/10' })).ok).toBe(false);
    expect(eligibility(lead({ email: null, hasPublicEmail: false })).ok).toBe(false);
    expect(eligibility(lead({ precheck: 'pending' })).ok).toBe(false);
    expect(eligibility(lead({})).ok).toBe(true);
  });
  it('信件依產品客製化，帶公開證據、單一 CTA 與固定簽名', () => {
    const mail = buildEmail(lead({}))!;
    expect(mail.subject).toContain('PDFelement');
    expect(mail.body).toContain('官網公告需要大量掃描文件轉檔。');
    expect(mail.body).not.toContain('另有說明');
    expect(mail.body).toContain('線上會議預約 https://calendar.app.google/VruV31X5Hkr87g439');
    expect(mail.body).toContain('停止聯絡');
    expect(mail.body).not.toMatch(/優惠|免費一個月|保證/);
  });
  it('沒有證據就不產生信', () => {
    expect(buildEmail(lead({ evidence: '' }))).toBeNull();
  });
  it('一批只含合格者，同一個 Email 只留一封，其他寫明原因', () => {
    const b = buildBatch([lead({ id: '1' }), lead({ id: '2' }), lead({ id: '3', product: 'Filmora' }), lead({ id: '4', precheck: 'no', email: 'x@b.example.invalid' })], 'PDFelement');
    expect(b.emails.map((e) => e.leadId)).toEqual(['1']);
    expect(b.held.map((h) => h.leadId).sort()).toEqual(['2', '4']);
  });
});

describe('AI 聯絡入口', () => {
  it('六個 AI 都在，而且是聯絡入口不是看板', () => {
    expect(AI_CONTACTS.map((c) => c.id)).toEqual(['grok', 'claude', 'chatgpt', 'gemini', 'copilot', 'deepseek', 'muse']);
    for (const c of AI_CONTACTS) expect(c.internal ? c.url.startsWith('/') && !c.url.startsWith('//') : c.url.startsWith('https://')).toBe(true);
    expect(AI_CONTACTS.find((c) => c.id === 'deepseek')).toMatchObject({ url: '/deepseek', internal: true });
    expect(AI_CONTACTS.find((c) => c.id === 'claude')?.opener).toBe('請你接手金總經理的工作。');
  });
});

const SECRET = 'test-session-secret-0123456789abcdef-xyz';
const USER = { kind: 'user', email: 'owner@example.invalid', issuedAt: 0, expiresAt: 0 } as const;
const TABLE = [
  ['編號', '單位', '公開商務 Email', '有無公開信箱', '公開需求證據', '建議方案', '產品類別', '可否進入寄信前檢查', '寄送狀態'],
  ['1', '測試甲公司', 'info@a.example.invalid', '有', '官網公告需要大量掃描文件轉檔。', '團隊版', 'PDFelement', '可', '尚未寄出'],
  ['2', '測試乙公司', 'info@b.example.invalid', '有', '徵才寫到要整理 PDF 表單。', '標準版', 'PDFelement', '可', '尚未寄出'],
  ['3', '測試丙公司', 'info@c.example.invalid', '有', '遠端支援需求。', '', 'RemotePC', '可', '尚未寄出'],
];
const read = async () => ({ kind: 'snapshot' as const, leads: TABLE, crm: null, pool: null, leadsUpdatedAt: null, crmUpdatedAt: null });

/** 有狀態的假 Gmail：草稿會記住收件人，寄出後從草稿匣移除。 */
function fakeGmail(opts: { sentTo?: string[]; existingDraftsTo?: string[] } = {}) {
  const calls: { url: string; method: string; body: string }[] = [];
  const drafts = new Map<string, string>();
  for (const to of opts.existingDraftsTo ?? []) drafts.set('old-' + to, to);
  let n = 0;
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({ url, method, body });
    if (!url.startsWith('http://127.0.0.1:9/')) throw new Error('unexpected host ' + url);
    const u = decodeURIComponent(url);
    const to = /to:(\S+?)(?:\s|$)/.exec(u)?.[1] ?? '';
    if (u.includes('/messages?')) return Response.json((opts.sentTo ?? []).includes(to) ? { messages: [{ id: 'm' }] } : {});
    if (u.includes('/drafts?')) return Response.json({ drafts: [...drafts].filter(([, t]) => t === to).map(([id]) => ({ id })) });
    if (url.endsWith('/drafts') && method === 'POST') {
      const mime = Buffer.from(JSON.parse(body).message.raw, 'base64url').toString('utf8');
      const rcpt = /^To: (\S+)$/m.exec(mime)?.[1] ?? '';
      const id = 'd' + ++n;
      drafts.set(id, rcpt);
      return Response.json({ id, message: { id: 'm' + n } });
    }
    if (url.endsWith('/drafts/send')) {
      const id = JSON.parse(body).id as string;
      if (!drafts.has(id)) return new Response('{}', { status: 404 });
      drafts.delete(id);
      return Response.json({ id: 'sent-' + id, threadId: 't' });
    }
    return new Response('{}', { status: 404 });
  });
  const count = (suffix: string, method = 'POST') => calls.filter((c) => c.url.endsWith(suffix) && c.method === method).length;
  return { fetchImpl, calls, drafts, count };
}

describe('放到草稿／一鍵全部寄出（假 Gmail）', () => {
  beforeEach(() => {
    vi.stubEnv('SESSION_SECRET', SECRET);
    vi.stubEnv('AUTH_ALLOWLIST', 'owner@example.invalid');
    vi.stubEnv('VERCEL', '');
    vi.stubEnv('GMAIL_API_BASE', 'http://127.0.0.1:9');
    vi.stubEnv('GMAIL_DEV_ACCESS_TOKEN', 'local-test');
  });
  afterEach(() => vi.unstubAllEnvs());
  const post = (path: string, body: unknown) => new Request('http://127.0.0.1:3000' + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  type Preview = { data: { product: string; items: { leadId: string; subject: string; alreadyDraft: boolean }[]; skipped: { reason: string }[]; planToken: string | null } };
  type Sent = { data: { requested: number; sent: { draftId: string }[]; failed: unknown[]; skipped: { reason: string }[] } };

  it('在 Vercel 上不接受本機 Gmail 覆寫', () => {
    expect(gmailApiBase({ GMAIL_API_BASE: 'http://127.0.0.1:9', VERCEL: '1' })).toBe('https://gmail.googleapis.com');
    expect(gmailApiBase({ GMAIL_API_BASE: 'https://evil.example' })).toBe('https://gmail.googleapis.com');
  });

  it('未登入不能建草稿、不能預覽、不能寄', async () => {
    expect((await handleCreateDrafts(post('/api/v2/outreach/drafts', { product: 'PDFelement' }), null, process.env, { read })).status).toBe(403);
    expect((await handleSendPreview(post('/api/v2/outreach/send-preview', { product: 'PDFelement' }), null, process.env, { read })).status).toBe(403);
    expect((await handleSendBatch(post('/api/v2/outreach/send', { product: 'PDFelement', confirmed: true }), null, process.env, { read })).status).toBe(403);
  });

  it('放到草稿：只建合格的、已寄過的略過、RemotePC 不建，不呼叫寄出', async () => {
    const g = fakeGmail({ sentTo: ['info@b.example.invalid'] });
    const res = await handleCreateDrafts(post('/api/v2/outreach/drafts', { product: 'PDFelement' }), USER, process.env, { read, fetch: g.fetchImpl });
    const body = (await res.json()) as { data: { created: { to: string }[]; skipped: { reason: string }[] } };
    expect(res.status).toBe(200);
    expect(body.data.created.map((c) => c.to)).toEqual(['info@a.example.invalid']);
    expect(body.data.skipped.some((s) => s.reason.includes('寄件備份'))).toBe(true);
    expect(g.count('/drafts/send')).toBe(0);
    expect(g.calls.some((c) => c.body.includes('c.example.invalid'))).toBe(false);
  });

  it('沒按「放到草稿」也能一鍵寄出：預覽不建不寄；確認後建立草稿並寄出', async () => {
    const g = fakeGmail({ sentTo: ['info@b.example.invalid'] });
    const pv = (await (await handleSendPreview(post('/api/v2/outreach/send-preview', { product: 'PDFelement' }), USER, process.env, { read, fetch: g.fetchImpl })).json()) as Preview;
    expect(pv.data.items.map((i) => i.leadId)).toEqual(['1']);
    expect(pv.data.items[0].subject).toContain('PDFelement');
    expect(g.count('/drafts')).toBe(0);
    expect(g.count('/drafts/send')).toBe(0);
    const res = await handleSendBatch(post('/api/v2/outreach/send', { product: 'PDFelement', planToken: pv.data.planToken, confirmed: true }), USER, process.env, { read, fetch: g.fetchImpl });
    const sent = (await res.json()) as Sent;
    expect(res.status).toBe(200);
    expect(sent.data.sent).toHaveLength(1);
    expect(g.count('/drafts')).toBe(1);
    expect(g.count('/drafts/send')).toBe(1);
  });

  it('沒有確認（confirmed 不是 true）不寄、不建', async () => {
    const g = fakeGmail();
    const pv = (await (await handleSendPreview(post('/api/v2/outreach/send-preview', { product: 'PDFelement' }), USER, process.env, { read, fetch: g.fetchImpl })).json()) as Preview;
    const res = await handleSendBatch(post('/api/v2/outreach/send', { product: 'PDFelement', planToken: pv.data.planToken }), USER, process.env, { read, fetch: g.fetchImpl });
    expect(res.status).toBe(400);
    expect(g.count('/drafts')).toBe(0);
    expect(g.count('/drafts/send')).toBe(0);
  });

  it('偽造或別的產品的確認內容不能寄', async () => {
    const g = fakeGmail();
    const forged = await handleSendBatch(post('/api/v2/outreach/send', { product: 'PDFelement', planToken: 'abc.def', confirmed: true }), USER, process.env, { read, fetch: g.fetchImpl });
    expect(forged.status).toBe(400);
    const pv = (await (await handleSendPreview(post('/api/v2/outreach/send-preview', { product: 'PDFelement' }), USER, process.env, { read, fetch: g.fetchImpl })).json()) as Preview;
    const other = await handleSendBatch(post('/api/v2/outreach/send', { product: 'Filmora', planToken: pv.data.planToken, confirmed: true }), USER, process.env, { read, fetch: g.fetchImpl });
    expect([400, 403]).toContain(other.status);
    expect(g.count('/drafts/send')).toBe(0);
  });

  it('先放到草稿再一鍵寄出：寄的是那批草稿，不重建', async () => {
    const g = fakeGmail();
    const created = (await (await handleCreateDrafts(post('/api/v2/outreach/drafts', { product: 'PDFelement' }), USER, process.env, { read, fetch: g.fetchImpl })).json()) as { data: { created: { draftId: string }[]; batchToken: string } };
    expect(created.data.created.map((c) => c.draftId)).toEqual(['d1', 'd2']);
    const pv = (await (await handleSendPreview(post('/api/v2/outreach/send-preview', { product: 'PDFelement', batchToken: created.data.batchToken }), USER, process.env, { read, fetch: g.fetchImpl })).json()) as Preview;
    expect(pv.data.items.map((i) => i.alreadyDraft)).toEqual([true, true]);
    const sent = (await (await handleSendBatch(post('/api/v2/outreach/send', { product: 'PDFelement', planToken: pv.data.planToken, confirmed: true }), USER, process.env, { read, fetch: g.fetchImpl })).json()) as Sent;
    expect(sent.data.sent.map((s) => s.draftId)).toEqual(['d1', 'd2']);
    expect(g.count('/drafts')).toBe(2);
  });

  it('別人（非本頁）已有的草稿、已寄過的都略過', async () => {
    const g = fakeGmail({ existingDraftsTo: ['info@a.example.invalid'], sentTo: ['info@b.example.invalid'] });
    const pv = (await (await handleSendPreview(post('/api/v2/outreach/send-preview', { product: 'PDFelement' }), USER, process.env, { read, fetch: g.fetchImpl })).json()) as Preview;
    expect(pv.data.items).toHaveLength(0);
    expect(pv.data.planToken).toBeNull();
  });

  it('狀態端點不再有寄出開關', async () => {
    const res = handleOutreachStatus(new Request('http://127.0.0.1:3000/api/v2/outreach/status'), USER, process.env);
    const body = (await res.json()) as { data: Record<string, unknown> };
    expect(body.data.gmailConnected).toBe(true);
    expect('sendEnabled' in body.data).toBe(false);
  });
});

describe('Gmail 權杖與信件格式', () => {
  it('權杖加密、過期即失效、竄改即失效', () => {
    const now = new Date('2026-12-16T12:00:00Z');
    const v = sealToken({ accessToken: 'tok', email: 'a@example.invalid', exp: now.getTime() / 1000 + 100 }, SECRET);
    expect(v).not.toContain('tok');
    expect(openToken(v, SECRET, now)?.accessToken).toBe('tok');
    expect(openToken(v, SECRET, new Date(now.getTime() + 200_000))).toBeNull();
    expect(openToken(v.slice(0, -2) + 'xx', SECRET, now)).toBeNull();
  });
  it('MIME：中文主旨編碼，拒絕標頭注入', () => {
    const m = buildMime('a@example.invalid', 'b@example.invalid', '測試', '內文');
    expect(m).toContain('Subject: =?UTF-8?B?');
    expect(() => buildMime('a@example.invalid', 'b@example.invalid\r\nBcc: c@x', 's', 'b')).toThrow();
  });
});
