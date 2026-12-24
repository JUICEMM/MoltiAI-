import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleCloseMeeting, handleCreateMeeting, handleGetRoom, handleMarkRead, handlePostMessage, handleReplyToDecision, handleResolveDecision } from '../../server/lib/meetings/handler';
import type { MeetingRoomData } from '../../src/meeting/model';
import { MemoryMeetingDb, taskRow } from '../helpers/memory-meeting-db';

const user = { kind: 'user', email: 'owner@example.com', issuedAt: 0, expiresAt: 4102444800 } as const;
const URL_BASE = 'http://127.0.0.1/api/v2/meetings';
let mem: MemoryMeetingDb;
let suffix: string[];
const deps = () => ({ db: { ok: true as const, client: mem }, now: new Date('2026-12-23T10:05:00Z'), random: () => suffix.shift() ?? 'ZZZZ' });
const req = (body: unknown, method = 'POST') => new Request(URL_BASE, { method, body: JSON.stringify(body) });
const room = async (query = '') => ((await (await handleGetRoom(new Request(URL_BASE + query), user, {}, deps())).json()) as { data: MeetingRoomData }).data;
const create = async (title = '回報今天進度') => ((await (await handleCreateMeeting(req({ title }), user, {}, deps())).json()) as { data: { meeting: { id: string } } }).data.meeting.id;
const say = (id: string, body: object) => handlePostMessage(req(body), id, user, {}, deps());

describe('/api/v2/meetings', () => {
  beforeEach(() => { mem = new MemoryMeetingDb(); suffix = ['AB12', 'CD34', 'EF56']; });

  it('沒有會議時 active 是 null；開會後成為目前會議，編號用台北日期', async () => {
    expect((await room()).active).toBeNull();
    expect(await create()).toBe('M-20261223-AB12');
    expect((await room()).active?.meeting).toMatchObject({ title: '回報今天進度', topic: '', status: 'open', messageCount: 0 });
  });

  it('讀會議室不快取，重新整理立刻看到新發言、已讀與待拍板', async () => {
    const first = await handleGetRoom(new Request(URL_BASE + '?_ts=1'), user, {}, deps());
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(first.headers.get('pragma')).toBe('no-cache');
    expect(first.headers.get('cdn-cache-control')).toBe('no-store');
    expect(first.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    const id = await create();
    await say(id, { content: '@Claude 請回覆', senderId: 'boss', needsDecision: true });
    const fresh = await handleGetRoom(new Request(URL_BASE + '?meeting=' + id + '&_ts=2'), user, {}, deps());
    expect(fresh.headers.get('cache-control')).toBe('no-store');
    const data = ((await fresh.json()) as { data: MeetingRoomData }).data;
    expect(data.meetings).toHaveLength(1);
    expect(data.active?.messages.at(-1)?.content).toBe('@Claude 請回覆');
    expect(data.active?.unread).toContain('claude');
    expect(data.pendingDecisions).toBe(1);
    expect(data.active?.receipts.find((r) => r.memberId === 'boss')?.lastReadSeq).toBe(1);
  });

  it('開會標題必填；編號撞到會重試', async () => {
    for (const body of [{}, { title: '  ' }, { title: '字'.repeat(121) }, { title: 'a', topic: 5 }]) expect((await handleCreateMeeting(req(body), user, {}, deps())).status).toBe(400);
    suffix = ['AB12', 'AB12', 'CD34'];
    expect([await create(), await create()]).toEqual(['M-20261223-AB12', 'M-20261223-CD34']);
  });

  it('發言依序編號、更新發言者已讀；老闆代貼 AI 回覆會註明', async () => {
    const id = await create();
    expect((await say(id, { content: '開始' })).status).toBe(201);
    expect((await say(id, { content: '收到', senderId: 'tanji', needsDecision: true })).status).toBe(201);
    const data = await room();
    expect(data.active?.messages.map((m) => [m.seq, m.senderId, m.senderName])).toEqual([[1, 'boss', '老闆（你）'], [2, 'muse', '探吉（Muse AI）']]);
    expect(data.active?.messages[1].roleLabel).toContain('老闆代貼');
    expect(data.active?.receipts.find((r) => r.memberId === 'muse')?.lastReadSeq).toBe(2);
    expect(data.active?.unread).toEqual(['boss', 'grok', 'chatgpt', 'claude', 'gemini', 'copilot', 'deepseek']);
    expect(data.pendingDecisions).toBe(1);
  });

  it('空白發言、未知成員、壞 JSON 回 400，不寫入', async () => {
    const id = await create();
    for (const body of [{ content: ' \0 ' }, { content: 'x', senderId: 'manus' }, { content: 'x', needsDecision: 'yes' }]) expect((await say(id, body)).status).toBe(400);
    expect((await handlePostMessage(new Request(URL_BASE, { method: 'POST', body: '{' }), id, user, {}, deps())).status).toBe(400);
    expect(mem.messages).toHaveLength(0);
  });

  it('標已讀不超過最新、不倒退', async () => {
    const id = await create();
    for (const content of ['a', 'b', 'c']) await say(id, { content, senderId: 'grok' });
    const read = async (seq?: number) => ((await (await handleMarkRead(req({ seq }), id, user, {}, deps())).json()) as { data: { receipt: { lastReadSeq: number } } }).data.receipt.lastReadSeq;
    expect(await read(2)).toBe(2);
    expect(await read(1)).toBe(2);
    expect(await read(99)).toBe(3);
    expect((await handleMarkRead(req({ seq: -1 }), id, user, {}, deps())).status).toBe(400);
  });

  it('結論空白不能關閉；關閉後不能發言或重複關閉，結論留存', async () => {
    const id = await create();
    for (const body of [{}, { conclusion: '' }, { conclusion: ' \n　' }]) expect((await handleCloseMeeting(req(body), id, user, {}, deps())).status).toBe(400);
    expect((await room()).active?.meeting.status).toBe('open');
    expect((await handleCloseMeeting(req({ conclusion: '照計畫進行' }), id, user, {}, deps())).status).toBe(200);
    expect((await handleCloseMeeting(req({ conclusion: '再關一次' }), id, user, {}, deps())).status).toBe(409);
    expect((await say(id, { content: '還能說嗎' })).status).toBe(409);
    expect((await room()).active).toBeNull();
    expect((await room('?meeting=' + id)).active?.meeting).toMatchObject({ status: 'closed', conclusion: '照計畫進行', closedBy: 'boss' });
  });

  it('只能拍板有標記的發言；會議關閉後仍可拍板', async () => {
    const id = await create();
    await say(id, { content: '一般發言' });
    await say(id, { content: '要不要做', senderId: 'claude', needsDecision: true });
    const patch = (msgId: string, body: unknown = { decisionResolved: true }) => handleResolveDecision(req(body, 'PATCH'), id, msgId, user, {}, deps());
    expect((await patch('1')).status).toBe(404);
    expect((await patch('2; DROP TABLE meetings')).status).toBe(404);
    expect((await patch('2', {})).status).toBe(400);
    await handleCloseMeeting(req({ conclusion: '散會' }), id, user, {}, deps());
    expect((await room()).pendingDecisions).toBe(1);
    expect((await patch('2')).status).toBe(200);
    expect((await room()).pendingDecisions).toBe(0);
  });

  it('老闆可針對單一待拍板事項送出回覆，寫入帶編號的老闆發言並標成已拍板', async () => {
    const id = await create();
    await say(id, { content: '一般發言' });
    await say(id, { content: '要不要做', senderId: 'claude', needsDecision: true });
    const reply = (msgId: string, body: unknown, auth: typeof user | null = user) => handleReplyToDecision(req(body), id, msgId, auth, {}, deps());
    expect((await reply('2', { content: '先做這個' }, null)).status).toBe(401);
    expect((await reply('1', { content: '不是待拍板' })).status).toBe(404);
    expect((await reply('2', { content: '  ' })).status).toBe(400);
    expect((await reply('2', { content: '先做這個' })).status).toBe(201);
    const data = await room();
    expect(data.active?.messages.at(-1)).toMatchObject({ senderId: 'boss', content: '回覆 #2（Claude Pro／Duet）：先做這個', needsDecision: false });
    expect(data.active?.messages.find((m) => m.id === '2')?.decisionResolved).toBe(true);
    expect(data.pendingDecisions).toBe(0);
    expect((await reply('2', { content: '再回一次' })).status).toBe(409);
  });

  it('會議關閉後仍可回覆待拍板事項', async () => {
    const id = await create();
    await say(id, { content: '要不要做', senderId: 'gemini', needsDecision: true });
    await handleCloseMeeting(req({ conclusion: '散會' }), id, user, {}, deps());
    expect((await handleReplyToDecision(req({ content: '照舊進行' }), id, '1', user, {}, deps())).status).toBe(201);
    const data = await room('?meeting=' + id);
    expect(data.active?.messages.at(-1)?.content).toBe('回覆 #1（Gemini Pro）：照舊進行');
    expect(data.pendingDecisions).toBe(0);
  });

  it('找不到或格式不對的會議回 404', async () => {
    for (const id of ['M-20261223-ZZZZ', "x' OR 1=1"]) {
      expect((await say(id, { content: 'x' })).status).toBe(404);
      expect((await handleMarkRead(req({}), id, user, {}, deps())).status).toBe(404);
      expect((await handleCloseMeeting(req({ conclusion: 'x' }), id, user, {}, deps())).status).toBe(404);
      expect((await handleGetRoom(new Request(URL_BASE + '?meeting=' + encodeURIComponent(id)), user, {}, deps())).status).toBe(404);
    }
  });

  it('未完成任務只算未完成；派工單或主持人讀不到時不補 0', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mem.tasks = [taskRow('T-1', 'todo'), taskRow('T-2', 'review'), taskRow('T-3', 'done')];
    mem.coordinator = 'tanji';
    expect(await room()).toMatchObject({ openTasks: 2, coordinator: { available: true, id: 'muse' } });
    mem.failOn = 'FROM board_';
    expect(await room()).toMatchObject({ openTasks: null, coordinator: { available: false, id: null } });
  });

  it('資料庫錯誤回 502，不外洩連線資訊；使用者輸入一律走參數', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const id = await create("'); DROP TABLE meetings; --");
    expect(mem.statements.every((s) => !s.sql.includes('DROP'))).toBe(true);
    mem.failOn = 'meeting';
    const res = await say(id, { content: 'x' });
    expect(res.status).toBe(502);
    expect(await res.text()).not.toMatch(/secret|postgres/);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret|postgres/);
  });
});
