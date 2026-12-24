import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleCreateMeeting, handleGetRoom, handlePostMessage, handleReplyToDecision } from '../../server/lib/meetings/handler';
import { handleAiRespond } from '../../server/lib/meetings/respond';
import { signMeetingWebhook } from '../../server/lib/meetings/hmac';
import { collectPendingMentions } from '../../server/lib/meetings/mentions';
import { aiReadiness, getAiStatus } from '../../server/lib/meetings/registry';
import { ANTHROPIC_MESSAGES_URL, OPENAI_CHAT_URL } from '../../server/lib/meetings/providers';
import type { MeetingRoomData } from '../../src/meeting/model';
import { FakeDb } from '../helpers/fake-db';
import { MemoryMeetingDb } from '../helpers/memory-meeting-db';

const user = { kind: 'user', email: 'owner@example.com', issuedAt: 0, expiresAt: 4102444800 } as const;
const URL_BASE = 'http://127.0.0.1/api/v2/meetings';
const OPENAI_KEY = 'test-openai-key-not-a-real-secret';
const GROK_SECRET = 'test-grok-webhook-secret-not-real';
const GROK_URL = 'https://example.test/grok-meeting';
const MUSE_SECRET = 'test-muse-webhook-secret-not-real';
const MUSE_URL = 'https://example.test/muse-meeting';
const ANTHROPIC_KEY = 'test-anthropic-key-not-a-real-secret';
const GEMINI_KEY = 'test-gemini-key-not-a-real-secret';
const MUSE_API_KEY = 'test-muse-api-key-not-a-real-secret';

let mem: MemoryMeetingDb;
let budget: FakeDb;
let suffix: string[];

const deps = (fetchImpl?: typeof fetch) => ({
  db: { ok: true as const, client: mem },
  budgetDb: { ok: true as const, client: budget },
  now: new Date('2026-12-23T10:05:00Z'),
  random: () => suffix.shift() ?? 'ZZZZ',
  fetchImpl,
});
const req = (body: unknown = {}, method = 'POST') => new Request(URL_BASE, { method, body: method === 'GET' ? undefined : JSON.stringify(body) });
const create = async () => ((await (await handleCreateMeeting(req({ title: '回報今天進度', topic: '本週分工' }), user, {}, deps())).json()) as { data: { meeting: { id: string } } }).data.meeting.id;
const post = (id: string, body: object, env: Record<string, string | undefined> = {}, fetchImpl?: typeof fetch) =>
  handlePostMessage(req(body), id, user, env, deps(fetchImpl));
const respond = (id: string, body: object, env: Record<string, string | undefined>, fetchImpl?: typeof fetch, auth: typeof user | null = user) =>
  handleAiRespond(req(body), id, auth, env, deps(fetchImpl));

const openaiFetch = (content: string): typeof fetch => vi.fn(async (input, init) => {
  expect(String(input)).toBe(OPENAI_CHAT_URL);
  const headers = new Headers(init?.headers);
  expect(headers.get('authorization')).toBe('Bearer ' + OPENAI_KEY);
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
}) as unknown as typeof fetch;

describe('七位 AI 即時回覆', () => {
  beforeEach(() => {
    mem = new MemoryMeetingDb();
    budget = new FakeDb();
    suffix = ['AB12'];
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('就緒狀態只回 configured 與 mode，不含金鑰', () => {
    const env = { OPENAI_API_KEY: OPENAI_KEY, GROK_MEETING_WEBHOOK_URL: GROK_URL, GROK_MEETING_WEBHOOK_SECRET: GROK_SECRET };
    expect(aiReadiness(env, 'chatgpt')).toEqual({ configured: true, mode: 'api', label: '即時' });
    expect(aiReadiness(env, 'grok')).toEqual({ configured: true, mode: 'webhook', label: '即時' });
    expect(aiReadiness(env, 'claude')).toEqual({ configured: false, mode: 'unconfigured', label: 'MCP/手動' });
    expect(aiReadiness({ MUSE_WEBHOOK_URL: MUSE_URL }, 'muse')).toEqual({ configured: false, mode: 'unconfigured', label: 'MCP/手動' });
    expect(aiReadiness({ MUSE_WEBHOOK_URL: MUSE_URL, MUSE_WEBHOOK_SECRET: MUSE_SECRET }, 'muse')).toEqual({ configured: true, mode: 'webhook', label: '即時' });
    expect(JSON.stringify(getAiStatus(env))).not.toMatch(/test-openai|secret|example\.test/);
  });

  it('老闆點名會列出 pendingMentions；AI 自己點名不會', async () => {
    const id = await create();
    const env = { OPENAI_API_KEY: OPENAI_KEY };
    const boss = await post(id, { content: '@ChatGPT @Claude 請看', senderId: 'boss' }, env);
    expect(boss.status).toBe(201);
    expect(((await boss.json()) as { data: { pendingMentions: { aiId: string; configured: boolean }[] } }).data.pendingMentions).toEqual([
      { aiId: 'chatgpt', configured: true, mode: 'api', label: '即時' },
      { aiId: 'claude', configured: false, mode: 'unconfigured', label: 'MCP/手動' },
    ]);
    const ai = await post(id, { content: '@ChatGPT 請接手', senderId: 'claude' }, env);
    expect(((await ai.json()) as { data: { pendingMentions: unknown[] } }).data.pendingMentions).toEqual([]);
    expect(collectPendingMentions('gemini', '@DeepSeek 請回', { DEEPSEEK_API_KEY: 'x' })).toEqual([]);
  });

  it('待拍板回覆裡的點名也會列出 pendingMentions', async () => {
    const id = await create();
    await post(id, { content: '要不要做', senderId: 'claude', needsDecision: true });
    const reply = await handleReplyToDecision(req({ content: '@Gemini 請評估' }), id, '1', user, { GEMINI_API_KEY: 'test-gemini' }, deps());
    expect(reply.status).toBe(201);
    expect(((await reply.json()) as { data: { pendingMentions: { aiId: string }[] } }).data.pendingMentions).toEqual([
      { aiId: 'gemini', configured: true, mode: 'api', label: '即時' },
    ]);
  });

  it('GET 會議室會帶 aiStatus，且不含秘密', async () => {
    await create();
    const res = await handleGetRoom(new Request(URL_BASE), user, { OPENAI_API_KEY: OPENAI_KEY }, deps());
    const data = ((await res.json()) as { data: MeetingRoomData }).data;
    expect(data.aiStatus.chatgpt).toEqual({ configured: true, mode: 'api', label: '即時' });
    expect(data.aiStatus.copilot.configured).toBe(false);
    expect(JSON.stringify(data.aiStatus)).not.toContain(OPENAI_KEY);
  });

  it('未設定的 AI 回 503 ai_not_configured，不呼叫上游', async () => {
    const id = await create();
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const res = await respond(id, { aiId: 'claude' }, {}, fetchImpl);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: 'ai_not_configured', aiId: 'claude', message: 'Claude 尚未設定站內 API 金鑰或 Webhook，請先用 MCP 或「叫人過來」' } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('ChatGPT 以自己的金鑰回覆並寫入 chatgpt 發言', async () => {
    const id = await create();
    const posted = await post(id, { content: '@ChatGPT 請整理', senderId: 'boss' }, { OPENAI_API_KEY: OPENAI_KEY });
    const triggerId = ((await posted.json()) as { data: { message: { id: string } } }).data.message.id;
    const fetchImpl = openaiFetch('{"content":"目前進度未知。","needsDecision":false}');
    const res = await respond(id, { aiId: 'chatgpt', triggerMessageId: triggerId }, { OPENAI_API_KEY: OPENAI_KEY }, fetchImpl);
    expect(res.status).toBe(201);
    const payload = (await res.json()) as { data: { status: string; message: { senderId: string; content: string; roleLabel: string } } };
    expect(payload.data).toMatchObject({ status: 'replied', message: { senderId: 'chatgpt', content: '目前進度未知。' } });
    expect(payload.data.message.roleLabel).not.toContain('老闆代貼');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('同一 triggerMessageId + aiId 不會重寫或重打', async () => {
    const id = await create();
    const posted = await post(id, { content: '@ChatGPT 請整理', senderId: 'boss' }, { OPENAI_API_KEY: OPENAI_KEY });
    const triggerId = ((await posted.json()) as { data: { message: { id: string } } }).data.message.id;
    const fetchImpl = openaiFetch('{"content":"第一次","needsDecision":false}');
    expect((await respond(id, { aiId: 'chatgpt', triggerMessageId: triggerId }, { OPENAI_API_KEY: OPENAI_KEY }, fetchImpl)).status).toBe(201);
    const again = await respond(id, { aiId: 'chatgpt', triggerMessageId: triggerId }, { OPENAI_API_KEY: OPENAI_KEY }, fetchImpl);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ data: { status: 'already_replied', aiId: 'chatgpt' } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(mem.messages.filter((m) => m.sender_id === 'chatgpt')).toHaveLength(1);
  });

  it('金總經理 Webhook 使用 Stripe 風格 HMAC，且 POST 發言當下就會叫醒', async () => {
    const id = await create();
    const fetchImpl = vi.fn(async (input, init) => {
      expect(String(input)).toBe(GROK_URL);
      const headers = new Headers(init?.headers);
      const raw = String(init?.body);
      const signature = headers.get('X-MoltiAI-Signature') ?? '';
      const matched = /^t=(\d+),v1=([0-9a-f]+)$/.exec(signature);
      expect(matched).toBeTruthy();
      const expected = createHmac('sha256', GROK_SECRET).update(matched![1] + '.' + raw).digest('hex');
      expect(matched![2]).toBe(expected);
      expect(JSON.parse(raw)).toMatchObject({ event: 'meeting.mention', meetingId: id, senderId: 'boss' });
      expect(raw).not.toContain(GROK_SECRET);
      return new Response('{}', { status: 202 });
    }) as unknown as typeof fetch;
    const env = { GROK_MEETING_WEBHOOK_URL: GROK_URL, GROK_MEETING_WEBHOOK_SECRET: GROK_SECRET };
    const posted = await post(id, { content: '@金總經理 請回報', senderId: 'boss' }, env, fetchImpl);
    expect(posted.status).toBe(201);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const triggerId = ((await posted.json()) as { data: { message: { id: string } } }).data.message.id;
    const again = await respond(id, { aiId: 'grok', triggerMessageId: triggerId }, env, fetchImpl);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ data: { status: 'already_dispatched' } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('HMAC 簽章格式是 t=<unix>,v1=<hex>', () => {
    const body = '{"event":"meeting.mention"}';
    const header = signMeetingWebhook(GROK_SECRET, body, 1_700_000_000);
    const v1 = createHmac('sha256', GROK_SECRET).update('1700000000.' + body).digest('hex');
    expect(header).toBe('t=1700000000,v1=' + v1);
  });

  it('一鍵請金總經理發言不必帶 triggerMessageId，會送手動叫醒並回 202', async () => {
    const id = await create();
    const fetchImpl = vi.fn(async (_input, init) => {
      const raw = JSON.parse(String(init?.body)) as { triggerMessageId: string; content: string; senderId: string };
      expect(raw.senderId).toBe('boss');
      expect(raw.content).toBe('老闆點名請你立即發言');
      expect(raw.triggerMessageId).toMatch(/^manual-\d+$/);
      return new Response('{}', { status: 202 });
    }) as unknown as typeof fetch;
    const res = await respond(id, { aiId: 'grok' }, { GROK_MEETING_WEBHOOK_URL: GROK_URL, GROK_MEETING_WEBHOOK_SECRET: GROK_SECRET }, fetchImpl);
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ data: { status: 'dispatched', aiId: 'grok' } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('探吉 Webhook 必須有簽名密鑰，且只送 X-MoltiAI-Signature、不把密鑰放進 Bearer', async () => {
    const id = await create();
    const unsigned = await respond(id, { aiId: 'muse' }, { MUSE_WEBHOOK_URL: MUSE_URL }, vi.fn() as unknown as typeof fetch);
    expect(unsigned.status).toBe(503);
    const fetchImpl = vi.fn(async (_input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('X-MoltiAI-Signature')).toMatch(/^t=\d+,v1=[0-9a-f]+$/);
      expect(headers.get('authorization')).toBeNull();
      expect(JSON.stringify([...headers.entries()])).not.toContain(MUSE_SECRET);
      return new Response('{}', { status: 202 });
    }) as unknown as typeof fetch;
    const res = await respond(id, { aiId: 'muse' }, { MUSE_WEBHOOK_URL: MUSE_URL, MUSE_WEBHOOK_SECRET: MUSE_SECRET }, fetchImpl);
    expect(res.status).toBe(202);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('Claude 與探吉 API 會先過預算護欄', async () => {
    const id = await create();
    const claudeFetch = vi.fn(async (input) => {
      expect(String(input)).toBe(ANTHROPIC_MESSAGES_URL);
      return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"content":"Claude 已讀。","needsDecision":false}' }] }), { status: 200 });
    }) as unknown as typeof fetch;
    expect((await respond(id, { aiId: 'claude' }, { ANTHROPIC_API_KEY: ANTHROPIC_KEY }, claudeFetch)).status).toBe(201);
    expect(budget.audit[0]).toMatchObject({ services: ['anthropic'], status: 'succeeded' });

    const museFetch = vi.fn(async (input) => {
      expect(String(input)).toBe('https://muse.example.test/chat/completions');
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"content":"探吉已讀。","needsDecision":false}' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    expect((await respond(id, { aiId: 'muse' }, { MUSE_API_BASE_URL: 'https://muse.example.test', MUSE_API_KEY: MUSE_API_KEY }, museFetch)).status).toBe(201);
    expect(budget.audit[1]).toMatchObject({ services: ['muse'], status: 'succeeded' });
  });

  it('超過 2 分鐘仍停在 claimed 的佔位可以重搶', async () => {
    const id = await create();
    const posted = await post(id, { content: '@ChatGPT 請整理', senderId: 'boss' }, { OPENAI_API_KEY: OPENAI_KEY });
    const triggerId = ((await posted.json()) as { data: { message: { id: string } } }).data.message.id;
    mem.aiReplies.push({ workspace_id: 'moltiai', meeting_id: id, trigger_message_id: triggerId, ai_id: 'chatgpt', status: 'claimed', reply_message_id: null, updated_at: '2026-12-23T10:02:00.000Z' });
    const fetchImpl = openaiFetch('{"content":"重試成功","needsDecision":false}');
    const res = await respond(id, { aiId: 'chatgpt', triggerMessageId: triggerId }, { OPENAI_API_KEY: OPENAI_KEY }, fetchImpl);
    expect(res.status).toBe(201);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('Copilot 一鍵發言若服務回 202，也回 dispatched 而不是 502', async () => {
    const id = await create();
    const fetchImpl = vi.fn(async () => new Response('', { status: 202 })) as unknown as typeof fetch;
    const res = await respond(id, { aiId: 'copilot' }, { COPILOT_SERVICE_URL: 'https://example.test/copilot', COPILOT_SERVICE_TOKEN: 'test-copilot-token' }, fetchImpl);
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ data: { status: 'dispatched', aiId: 'copilot' } });
  });

  it('Gemini 用 systemInstruction，不把系統提示拼進使用者內容', async () => {
    const id = await create();
    const fetchImpl = vi.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { systemInstruction?: { parts?: { text?: string }[] }; contents?: { parts?: { text?: string }[] }[] };
      expect(body.systemInstruction?.parts?.[0]?.text).toContain('台灣繁體中文');
      expect(body.contents?.[0]?.parts?.[0]?.text).toContain('本週分工');
      expect(body.contents?.[0]?.parts?.[0]?.text).not.toContain('台灣繁體中文');
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"content":"Gemini 已讀。","needsDecision":false}' }] } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    expect((await respond(id, { aiId: 'gemini' }, { GEMINI_API_KEY: GEMINI_KEY }, fetchImpl)).status).toBe(201);
  });

  it('未登入不能叫 AI 回覆', async () => {
    const id = await create();
    expect((await respond(id, { aiId: 'chatgpt' }, { OPENAI_API_KEY: OPENAI_KEY }, vi.fn() as unknown as typeof fetch, null)).status).toBe(401);
  });

  it('COPILOT_PROXY_VIA_OPENAI 時代班標籤、前綴與 OpenAI 呼叫；真實 Copilot 金鑰優先', async () => {
    const proxyEnv = { COPILOT_PROXY_VIA_OPENAI: 'TRUE', OPENAI_API_KEY: OPENAI_KEY };
    expect(aiReadiness(proxyEnv, 'copilot')).toEqual({ configured: true, mode: 'api', label: '即時（ChatGPT 代班）', proxiedBy: 'openai' });
    expect(aiReadiness({ COPILOT_PROXY_VIA_OPENAI: '1', OPENAI_API_KEY: OPENAI_KEY }, 'copilot').label).toBe('即時（ChatGPT 代班）');
    expect(aiReadiness({ COPILOT_PROXY_VIA_OPENAI: 'true' }, 'copilot')).toEqual({ configured: false, mode: 'unconfigured', label: 'MCP/手動' });
    expect(aiReadiness({
      COPILOT_API_BASE_URL: 'https://copilot.example.test', COPILOT_API_KEY: 'test-copilot-api-key-not-a-real-secret',
      COPILOT_PROXY_VIA_OPENAI: 'true', OPENAI_API_KEY: OPENAI_KEY,
    }, 'copilot')).toEqual({ configured: true, mode: 'api', label: '即時' });

    const id = await create();
    const posted = await post(id, { content: '@Copilot 請整理文件重點', senderId: 'boss' }, proxyEnv);
    expect(((await posted.json()) as { data: { pendingMentions: unknown[] } }).data.pendingMentions).toEqual([
      { aiId: 'copilot', configured: true, mode: 'api', label: '即時（ChatGPT 代班）', proxiedBy: 'openai' },
    ]);
    const triggerId = ((await (await post(id, { content: '@copilot 請再補一句', senderId: 'boss' }, proxyEnv)).json()) as { data: { message: { id: string } } }).data.message.id;
    const fetchImpl = vi.fn(async (input, init) => {
      expect(String(input)).toBe(OPENAI_CHAT_URL);
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe('Bearer ' + OPENAI_KEY);
      const body = JSON.parse(String(init?.body)) as { model?: string; max_tokens?: number; messages?: { role?: string; content?: string }[] };
      expect(body.model).toBe('gpt-4o-mini');
      expect(body.max_tokens).toBe(1500);
      expect(body.messages?.[0]?.content).toContain('目前暫由 ChatGPT 模型代班');
      expect(body.messages?.[0]?.content).toContain('台灣繁體中文');
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"content":"文件重點未知。","needsDecision":false}' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const res = await respond(id, { aiId: 'copilot', triggerMessageId: triggerId }, proxyEnv, fetchImpl);
    expect(res.status).toBe(201);
    const payload = (await res.json()) as { data: { status: string; proxiedBy?: string; message: { senderId: string; content: string; roleLabel: string } } };
    expect(payload.data.proxiedBy).toBe('openai');
    expect(payload.data.message).toMatchObject({ senderId: 'copilot', content: '【ChatGPT 代班】文件重點未知。' });
    expect(payload.data.message.roleLabel).toContain('ChatGPT 代班');
    expect(budget.audit.at(-1)).toMatchObject({ services: ['openai'], status: 'succeeded' });

    const nativeFetch = vi.fn(async (input) => {
      expect(String(input)).toBe('https://copilot.example.test/chat/completions');
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"content":"原生 Copilot 回覆。","needsDecision":false}' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const native = await respond(id, { aiId: 'copilot' }, {
      COPILOT_API_BASE_URL: 'https://copilot.example.test', COPILOT_API_KEY: 'test-copilot-api-key-not-a-real-secret',
      COPILOT_PROXY_VIA_OPENAI: 'true', OPENAI_API_KEY: OPENAI_KEY,
    }, nativeFetch);
    expect(native.status).toBe(201);
    const nativePayload = (await native.json()) as { data: { message: { content: string }; proxiedBy?: string } };
    expect(nativePayload.data).toMatchObject({ message: { content: '原生 Copilot 回覆。' } });
    expect(nativePayload.data.proxiedBy).toBeUndefined();
  });

  it('MUSE_LOCAL_DAEMON 顯示本機即時監聽，@探吉與一鍵點名都不報手動錯誤', async () => {
    expect(aiReadiness({ MUSE_LOCAL_DAEMON: 'True' }, 'muse')).toEqual({ configured: true, mode: 'local_daemon', label: '本機即時監聽' });
    expect(aiReadiness({ MUSE_LOCAL_DAEMON: '1' }, 'muse').mode).toBe('local_daemon');
    expect(aiReadiness({
      MUSE_WEBHOOK_URL: MUSE_URL, MUSE_WEBHOOK_SECRET: MUSE_SECRET, MUSE_LOCAL_DAEMON: 'true',
    }, 'muse')).toEqual({ configured: true, mode: 'webhook', label: '即時' });
    expect(aiReadiness({
      MUSE_API_BASE_URL: 'https://muse.example.test', MUSE_API_KEY: MUSE_API_KEY, MUSE_LOCAL_DAEMON: 'true',
    }, 'muse')).toEqual({ configured: true, mode: 'api', label: '即時' });

    const id = await create();
    const env = { MUSE_LOCAL_DAEMON: 'true' };
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const posted = await post(id, { content: '@探吉 請看內容進度', senderId: 'boss' }, env, fetchImpl);
    expect(posted.status).toBe(201);
    const pending = ((await posted.json()) as { data: { pendingMentions: unknown[]; message: { id: string } } }).data;
    expect(pending.pendingMentions).toEqual([{ aiId: 'muse', configured: true, mode: 'local_daemon', label: '本機即時監聽' }]);
    expect(fetchImpl).not.toHaveBeenCalled();

    const mentioned = await respond(id, { aiId: 'muse', triggerMessageId: pending.message.id }, env, fetchImpl);
    expect(mentioned.status).toBe(202);
    expect(await mentioned.json()).toMatchObject({ data: { status: 'dispatched', aiId: 'muse', mode: 'local_daemon', message: '已通知探吉本機監聽，約 15–25 秒內自動回覆' } });

    const room = ((await (await handleGetRoom(new Request(URL_BASE + '?meeting=' + id), user, env, deps())).json()) as { data: MeetingRoomData }).data;
    expect(room.aiStatus.muse).toEqual({ configured: true, mode: 'local_daemon', label: '本機即時監聽' });
    expect(room.active?.messages.some((m) => m.content === '@探吉 請就目前議題提供你的看法。')).toBe(false);

    const again = await create();
    const oneClick = await respond(again, { aiId: 'muse' }, env, fetchImpl);
    expect(oneClick.status).toBe(202);
    expect(await oneClick.json()).toMatchObject({ data: { mode: 'local_daemon', message: '已通知探吉本機監聽，約 15–25 秒內自動回覆' } });
    const after = ((await (await handleGetRoom(new Request(URL_BASE + '?meeting=' + again), user, env, deps())).json()) as { data: MeetingRoomData }).data;
    expect(after.active?.messages.at(-1)).toMatchObject({ senderId: 'boss', content: '@探吉 請就目前議題提供你的看法。' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
