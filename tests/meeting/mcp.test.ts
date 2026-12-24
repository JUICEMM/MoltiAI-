import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleMcpMeeting, MCP_TOOLS } from '../../server/lib/meetings/mcp';
import { MemoryMeetingDb, taskRow } from '../helpers/memory-meeting-db';

const TOKEN = 'test-meeting-mcp-token-0123456789abcdef';
const env = { MCP_MEETING_TOKEN: TOKEN };
const ID = 'M-20261223-AB12';
let mem: MemoryMeetingDb;

const send = (body: unknown, method = 'POST') => handleMcpMeeting(
  new Request('http://127.0.0.1/api/mcp/meeting', { method, headers: { authorization: 'Bearer ' + TOKEN }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) }),
  env, { db: { ok: true, client: mem } },
);
interface Reply { id: unknown; result?: { content: { text: string }[]; isError?: boolean; [key: string]: unknown }; error?: { code: number; message: string } }
const rpc = async (method: string, params?: unknown) => (await (await send({ jsonrpc: '2.0', id: 7, method, params })).json()) as Reply;
const tool = (name: string, args: object = {}) => rpc('tools/call', { name, arguments: args });
const ok = async (name: string, args: object = {}) => {
  const reply = await tool(name, args);
  expect(reply.error).toBeUndefined();
  expect(reply.result?.isError).toBeUndefined();
  return JSON.parse(reply.result?.content[0].text ?? '') as Record<string, never>;
};

describe('/api/mcp/meeting', () => {
  beforeEach(async () => {
    mem = new MemoryMeetingDb();
    await mem.query('INSERT INTO meetings (id)', [ID, 'moltiai', '回報今天進度', '分工', 'boss']);
  });

  it('initialize 回伺服器資訊與協定版本', async () => {
    const { result } = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    expect(result).toMatchObject({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'moltiai-meeting-room' } });
  });

  it('通知回 202 且沒有內容；沒有 id 的 tools/call 不會執行', async () => {
    for (const msg of [{ jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', method: 'tools/call', params: { name: 'close_meeting', arguments: { meeting_id: ID, conclusion: 'x' } } }]) {
      const res = await send(msg);
      expect(res.status).toBe(202);
      expect(await res.text()).toBe('');
    }
    expect(mem.meetings[0].status).toBe('open');
  });

  it('tools/list 列出六個工具，每個都有 schema；成員代號不含老闆，探吉只有一位', async () => {
    const { result } = await rpc('tools/list');
    const tools = result?.tools as typeof MCP_TOOLS;
    expect(tools.map((t) => t.name)).toEqual(['list_meetings', 'get_meeting_state', 'post_meeting_message', 'mark_meeting_read', 'close_meeting', 'list_open_tasks']);
    expect(tools.every((t) => t.inputSchema.type === 'object' && t.description)).toBe(true);
    const members = (tools[2].inputSchema.properties as { member_id: { enum: string[] } }).member_id.enum;
    expect(members).toEqual(['grok', 'chatgpt', 'claude', 'gemini', 'muse', 'copilot', 'deepseek']);
  });

  it('發言、讀狀態、標已讀整條走得通', async () => {
    await ok('post_meeting_message', { meeting_id: ID, member_id: 'claude', content: '需要決定版本', needs_decision: true });
    await ok('post_meeting_message', { meeting_id: ID, member_id: 'tanji', content: '收到' });
    expect(await ok('mark_meeting_read', { meeting_id: ID, member_id: 'claude' })).toMatchObject({ last_read_seq: 2 });
    const state = await ok('get_meeting_state') as unknown as { messages: { seq: number; sender_name: string; created_at: string }[]; unread_members: { member_id: string }[]; unresolved_decisions: { seq: number }[] };
    expect(state.messages.map((m) => [m.seq, m.sender_name])).toEqual([[1, 'Claude Pro／Duet'], [2, '探吉（Muse AI）']]);
    expect(state.messages[0].created_at).toBe('2026/12/23 18:05（台北時間）');
    expect(state.unread_members.map((m) => m.member_id)).toEqual(['boss', 'grok', 'chatgpt', 'gemini', 'copilot', 'deepseek']);
    expect(state.unresolved_decisions.map((m) => m.seq)).toEqual([1]);
    expect(state.messages.every((m) => Array.isArray((m as { mentions?: unknown }).mentions))).toBe(true);
    expect(await ok('get_meeting_state', { meeting_id: ID, after_seq: 1 })).toMatchObject({ omitted_older_messages: 0, messages: [{ seq: 2 }] });
    expect(await ok('get_meeting_state', { meeting_id: ID, limit: 1 })).toMatchObject({ omitted_older_messages: 1, messages: [{ seq: 2 }] });
  });

  it('get_meeting_state 會列出被 @ 的成員，方便被點名的 AI 回覆', async () => {
    await ok('post_meeting_message', { meeting_id: ID, member_id: 'grok', content: '@Claude @DeepSeek 請各自回覆' });
    const state = await ok('get_meeting_state') as unknown as { messages: { mentions: string[] }[]; mentioned_messages: { seq: number; mentions: string[] }[] };
    expect(state.messages[0].mentions).toEqual(['claude', 'deepseek']);
    expect(state.mentioned_messages).toEqual([{ seq: 1, mentions: ['claude', 'deepseek'], content: '@Claude @DeepSeek 請各自回覆' }]);
  });

  it('不能冒充老闆或用未知成員', async () => {
    for (const member_id of ['boss', 'manus', undefined]) expect((await tool('post_meeting_message', { meeting_id: ID, member_id, content: 'x' })).error?.code).toBe(-32602);
    expect(mem.messages).toHaveLength(0);
  });

  it('關閉會議：沒有結論回 -32602；有結論才關閉，之後發言回 isError', async () => {
    for (const conclusion of [undefined, '', '  ']) expect((await tool('close_meeting', { meeting_id: ID, conclusion })).error?.code).toBe(-32602);
    expect(mem.meetings[0].status).toBe('open');
    expect(await ok('close_meeting', { meeting_id: ID, conclusion: '照計畫進行', member_id: 'grok' })).toMatchObject({ closed: { status: 'closed', conclusion: '照計畫進行', closed_by: '金總經理（Grok Bot）' } });
    expect((await tool('post_meeting_message', { meeting_id: ID, member_id: 'grok', content: 'x' })).result?.isError).toBe(true);
    expect((await tool('close_meeting', { meeting_id: ID, conclusion: 'x' })).result?.isError).toBe(true);
    expect((await tool('get_meeting_state')).result?.isError).toBe(true);
    expect(await ok('list_meetings', { status: 'closed' })).toMatchObject({ meetings: [{ meeting_id: ID, conclusion: '照計畫進行' }] });
    expect(await ok('list_meetings', { status: 'open' })).toEqual({ meetings: [] });
  });

  it('list_open_tasks 只列未完成，可依成員篩選', async () => {
    mem.tasks = [taskRow('T-1', 'todo'), taskRow('T-2', 'done'), taskRow('T-3', 'doing', 'tanji')];
    expect((await ok('list_open_tasks') as unknown as { tasks: unknown[] }).tasks).toHaveLength(2);
    expect(await ok('list_open_tasks', { member_id: 'muse' })).toMatchObject({ tasks: [{ task_id: 'T-3', assignee: '探吉（Muse AI）' }] });
  });

  it('JSON-RPC 錯誤碼', async () => {
    const code = async (body: unknown) => { const res = await send(body); return [res.status, ((await res.json()) as Reply).error?.code]; };
    expect(await code('{')).toEqual([400, -32700]);
    expect(await code({ id: 1, method: 'ping' })).toEqual([400, -32600]);
    expect(await code({ jsonrpc: '2.0', id: null, method: 'ping' })).toEqual([400, -32600]);
    expect(await code([])).toEqual([400, -32600]);
    expect(await code({ jsonrpc: '2.0', id: 1, method: 'nope' })).toEqual([200, -32601]);
    expect(await code({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'toString' } })).toEqual([200, -32602]);
    expect(await code({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'mark_meeting_read', arguments: { meeting_id: "x' OR 1=1", member_id: 'grok' } } })).toEqual([200, -32602]);
    for (const method of ['GET', 'DELETE']) expect((await send(null, method)).status).toBe(405);
  });

  it('批次依序執行，通知不回覆', async () => {
    const say = (id: number, content: string) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'post_meeting_message', arguments: { meeting_id: ID, member_id: 'grok', content } } });
    const replies = (await (await send([say(1, 'a'), { jsonrpc: '2.0', method: 'notifications/initialized' }, say(2, 'b')])).json()) as Reply[];
    expect(replies.map((r) => r.id)).toEqual([1, 2]);
    expect(mem.messages.map((m) => m.content)).toEqual(['a', 'b']);
  });

  it('資料庫壞掉或未設定時回 isError，不外洩細節', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mem.failOn = 'meetings';
    const reply = await tool('list_meetings');
    expect(reply.result?.isError).toBe(true);
    expect(JSON.stringify(reply)).not.toMatch(/secret|postgres/);
    const res = await handleMcpMeeting(new Request('http://x/', { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_meetings' } }) }), env);
    expect(((await res.json()) as Reply).result?.isError).toBe(true);
  });
});
