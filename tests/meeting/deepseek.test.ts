import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleCloseMeeting, handleCreateMeeting, handleGetRoom, handlePostMessage } from '../../server/lib/meetings/handler';
import { buildDeepSeekMeetingPrompt, handleDeepSeekSpeak, parseDeepSeekMeetingReply } from '../../server/lib/meetings/deepseek';
import { DEEPSEEK_CHAT_URL } from '../../server/lib/deepseek/client';
import type { MeetingRoomData } from '../../src/meeting/model';
import { FakeDb } from '../helpers/fake-db';
import { MemoryMeetingDb } from '../helpers/memory-meeting-db';

const user = { kind: 'user', email: 'owner@example.com', issuedAt: 0, expiresAt: 4102444800 } as const;
const URL_BASE = 'http://127.0.0.1/api/v2/meetings';
const TEST_KEY = 'test-deepseek-key-not-a-real-secret';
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
const env = { DEEPSEEK_API_KEY: TEST_KEY, DEEPSEEK_MODEL: 'deepseek-flash' };
const req = (body: unknown = {}, method = 'POST') => new Request(URL_BASE, { method, body: method === 'GET' ? undefined : JSON.stringify(body) });
const room = async (query = '') => ((await (await handleGetRoom(new Request(URL_BASE + query), user, {}, deps())).json()) as { data: MeetingRoomData }).data;
const create = async () => ((await (await handleCreateMeeting(req({ title: '回報今天進度', topic: '本週分工' }), user, {}, deps())).json()) as { data: { meeting: { id: string } } }).data.meeting.id;
const speak = (id: string, fetchImpl?: typeof fetch, auth: typeof user | null = user, speakEnv: Record<string, string | undefined> = env) =>
  handleDeepSeekSpeak(req({}), id, auth, speakEnv, deps(fetchImpl));

const deepSeekFetch = (content: string, status = 200): typeof fetch => vi.fn(async (input, init) => {
  expect(String(input)).toBe(DEEPSEEK_CHAT_URL);
  expect(init?.method).toBe('POST');
  const headers = new Headers(init?.headers);
  expect(headers.get('authorization')).toBe('Bearer ' + TEST_KEY);
  const body = JSON.parse(String(init?.body)) as { model: string; messages: { role: string; content: string }[] };
  expect(body.model).toBe('deepseek-flash');
  expect(body.messages[0].content).toContain('台灣繁體中文');
  expect(body.messages[0].content).toContain('未知');
  expect(body.messages[1].content).toContain('本週分工');
  expect(body.messages[1].content).toContain('開始開會');
  return new Response(JSON.stringify({ model: 'deepseek-flash', choices: [{ message: { content } }] }), { status, headers: { 'content-type': 'application/json' } });
}) as unknown as typeof fetch;

describe('POST /api/v2/meetings/:id/deepseek', () => {
  beforeEach(() => {
    mem = new MemoryMeetingDb();
    budget = new FakeDb();
    suffix = ['AB12'];
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('未登入回 401，不呼叫 DeepSeek', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const id = await create();
    expect((await speak(id, fetchImpl, null)).status).toBe(401);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mem.messages).toHaveLength(0);
  });

  it('讀會議、呼叫 DeepSeek、以 deepseek 身分寫入並標已讀', async () => {
    const id = await create();
    await handlePostMessage(req({ content: '開始開會' }), id, user, {}, deps());
    const fetchImpl = deepSeekFetch('{"content":"目前進度：已確認議題。未知數字寫未知。","needsDecision":true}');
    const res = await speak(id, fetchImpl);
    expect(res.status).toBe(201);
    const payload = (await res.json()) as { data: { message: { senderId: string; content: string; needsDecision: boolean; roleLabel: string }; room: MeetingRoomData } };
    expect(payload.data.message).toMatchObject({ senderId: 'deepseek', needsDecision: true, content: '目前進度：已確認議題。未知數字寫未知。' });
    expect(payload.data.message.roleLabel).not.toContain('老闆代貼');
    expect(payload.data.room.active?.messages.at(-1)?.senderId).toBe('deepseek');
    expect(payload.data.room.active?.receipts.find((r) => r.memberId === 'deepseek')?.lastReadSeq).toBe(2);
    expect((await room()).active?.messages.map((m) => m.senderId)).toEqual(['boss', 'deepseek']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(budget.audit[0]).toMatchObject({ route: 'POST /api/v2/meetings/:id/deepseek', services: ['deepseek'], status: 'succeeded' });
  });

  it('會議已關閉回 409，不呼叫 DeepSeek', async () => {
    const id = await create();
    await handleCloseMeeting(req({ conclusion: '散會' }), id, user, {}, deps());
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    expect((await speak(id, fetchImpl)).status).toBe(409);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('未設定 DeepSeek 金鑰回 503，並用繁中說明', async () => {
    const id = await create();
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const res = await speak(id, fetchImpl, user, {});
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { message: '尚未設定 DeepSeek API 金鑰，無法讓站內 DeepSeek 發言。' } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('DeepSeek 失敗不寫入發言', async () => {
    const id = await create();
    await handlePostMessage(req({ content: '開始開會' }), id, user, {}, deps());
    const fetchImpl = deepSeekFetch('ignored', 500);
    const res = await speak(id, fetchImpl);
    expect(res.status).toBe(502);
    expect(mem.messages).toHaveLength(1);
  });

  it('模型若沒回 JSON，仍把原文寫成 DeepSeek 發言', () => {
    expect(parseDeepSeekMeetingReply('進度正常，營收未知。')).toEqual({ content: '進度正常，營收未知。', needsDecision: false });
    expect(parseDeepSeekMeetingReply('這件事需要老闆拍板。')).toMatchObject({ needsDecision: true });
  });

  it('點名 DeepSeek 的發言會標在提示裡', async () => {
    const meeting = { id: 'M-20261223-AB12', title: '回報今天進度', topic: '本週分工', status: 'open' as const, conclusion: null, messageCount: 1, pendingDecisions: 0, createdBy: 'boss', closedBy: null, createdAt: '2026-12-23T10:00:00Z', closedAt: null, updatedAt: '2026-12-23T10:00:00Z' };
    const prompt = buildDeepSeekMeetingPrompt(meeting, [{ id: '1', meetingId: meeting.id, seq: 1, senderId: 'boss', senderName: '老闆（你）', roleLabel: '', content: '@DeepSeek 請整理待拍板', needsDecision: false, decisionResolved: false, createdAt: '2026-12-23T10:00:00Z' }], 0);
    expect(prompt).toContain('［@DeepSeek，請直接回覆］');
  });
});
