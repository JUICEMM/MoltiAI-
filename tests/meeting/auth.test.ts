import { H3 } from 'nitro/h3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import authMiddleware from '../../server/middleware/00.auth';
// @ts-expect-error 邊緣中介層是純 JS，沒有型別宣告
import edgeMiddleware from '../../middleware.js';
import listRoute from '../../server/api/v2/meetings.get';
import createRoute from '../../server/api/v2/meetings.post';
import messageRoute from '../../server/api/v2/meetings/[id]/messages.post';
import decisionRoute from '../../server/api/v2/meetings/[id]/messages/[msgId].patch';
import replyRoute from '../../server/api/v2/meetings/[id]/messages/[msgId]/reply.post';
import readRoute from '../../server/api/v2/meetings/[id]/read.post';
import closeRoute from '../../server/api/v2/meetings/[id]/close.post';
import deepseekRoute from '../../server/api/v2/meetings/[id]/deepseek.post';
import respondRoute from '../../server/api/v2/meetings/[id]/respond.post';
import mcpRoute from '../../server/api/mcp/meeting';
import { SESSION_COOKIE } from '../../server/lib/auth/config';
import { createSessionToken } from '../../server/lib/auth/session';
import { handleGetRoom, handleReplyToDecision } from '../../server/lib/meetings/handler';
import { handleDeepSeekSpeak } from '../../server/lib/meetings/deepseek';
import { handleAiRespond } from '../../server/lib/meetings/respond';
import { handleMcpMeeting } from '../../server/lib/meetings/mcp';

// 測試專用的假權杖。
const SECRET = 'test-session-secret-0123456789abcdef-xyz';
const MACHINE = 'test-machine-token-0123456789abcdef-xyz';
const MCP = 'test-meeting-mcp-token-0123456789abcdef';
const ORIGIN = 'http://127.0.0.1:3000';
const MCP_PATH = '/api/mcp/meeting';

const ROUTES: [method: string, path: string][] = [
  ['GET', '/api/v2/meetings'],
  ['POST', '/api/v2/meetings'],
  ['POST', '/api/v2/meetings/M-20261223-AB12/messages'],
  ['POST', '/api/v2/meetings/M-20261223-AB12/read'],
  ['POST', '/api/v2/meetings/M-20261223-AB12/close'],
  ['POST', '/api/v2/meetings/M-20261223-AB12/deepseek'],
  ['POST', '/api/v2/meetings/M-20261223-AB12/respond'],
  ['PATCH', '/api/v2/meetings/M-20261223-AB12/messages/1'],
  ['POST', '/api/v2/meetings/M-20261223-AB12/messages/1/reply'],
];

function app() {
  const h3 = new H3();
  h3.use(authMiddleware);
  h3.get('/api/v2/meetings', listRoute);
  h3.post('/api/v2/meetings', createRoute);
  h3.post('/api/v2/meetings/:id/messages', messageRoute);
  h3.patch('/api/v2/meetings/:id/messages/:msgId', decisionRoute);
  h3.post('/api/v2/meetings/:id/messages/:msgId/reply', replyRoute);
  h3.post('/api/v2/meetings/:id/read', readRoute);
  h3.post('/api/v2/meetings/:id/close', closeRoute);
  h3.post('/api/v2/meetings/:id/deepseek', deepseekRoute);
  h3.post('/api/v2/meetings/:id/respond', respondRoute);
  h3.all(MCP_PATH, mcpRoute);
  return h3;
}
const call = (method: string, path: string, headers: Record<string, string> = {}, body = '{}') =>
  app().request(ORIGIN + path, { method, headers, ...(method === 'GET' ? {} : { body }) });
const bearer = (token: string) => ({ authorization: 'Bearer ' + token });
const cookie = () => ({ cookie: SESSION_COOKIE + '=' + createSessionToken('owner@example.com', SECRET), origin: ORIGIN });
const ping = '{"jsonrpc":"2.0","id":1,"method":"ping"}';

describe('會議室的登入與權杖保護', () => {
  beforeEach(() => {
    vi.stubEnv('SESSION_SECRET', SECRET);
    vi.stubEnv('V2_MACHINE_TOKEN', MACHINE);
    vi.stubEnv('AUTH_ALLOWLIST', 'owner@example.com');
    vi.stubEnv('MCP_MEETING_TOKEN', MCP);
    vi.stubEnv('DATABASE_URL', '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(ROUTES)('%s %s 未登入回 401（邊緣與伺服器兩層）', async (method, path) => {
    expect((await call(method, path)).status).toBe(401);
    expect((await edgeMiddleware(new Request(ORIGIN + path, { method }))).status).toBe(401);
  });

  it.each(ROUTES)('%s %s 不接受會議室 MCP 權杖；機器權杖回 403', async (method, path) => {
    expect((await call(method, path, bearer(MCP))).status).toBe(401);
    expect((await call(method, path, bearer(MACHINE))).status).toBe(403);
  });

  it('登入後可以進到處理程式（資料庫未設定時回 503，不假裝有資料）', async () => {
    expect((await call('GET', '/api/v2/meetings', cookie())).status).toBe(503);
  });

  it('登入但來自其他網站的寫入回 403', async () => {
    expect((await call('POST', '/api/v2/meetings', { ...cookie(), origin: 'https://evil.example' })).status).toBe(403);
  });

  it('MCP：沒帶、帶錯、帶登入 cookie、帶其他機器權杖都回 401', async () => {
    for (const headers of [{}, bearer('wrong'), bearer(MCP + 'x'), bearer(MACHINE), cookie(), { authorization: 'Basic ' + MCP }]) {
      for (const method of ['POST', 'GET', 'DELETE']) {
        const res = await call(method, MCP_PATH, headers, ping);
        expect(res.status).toBe(401);
        expect(res.headers.get('www-authenticate')).toBe('Bearer');
      }
    }
    expect((await edgeMiddleware(new Request(ORIGIN + MCP_PATH, { method: 'POST' }))).status).toBe(401);
  });

  it('MCP：環境變數未設定、空白或太短時，連相同的字串也回 401', async () => {
    for (const value of [undefined, '', '   ', 'short']) {
      vi.stubEnv('MCP_MEETING_TOKEN', value);
      for (const token of ['', 'short', 'undefined', MCP]) expect((await call('POST', MCP_PATH, bearer(token), ping)).status).toBe(401);
    }
  });

  it('MCP：權杖正確才通過', async () => {
    const res = await call('POST', MCP_PATH, bearer(MCP), ping);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
  });

  it('就算繞過中介層，處理程式自己也會拒絕', async () => {
    expect((await handleGetRoom(new Request(ORIGIN + '/api/v2/meetings'), null, {})).status).toBe(401);
    expect((await handleDeepSeekSpeak(new Request(ORIGIN + '/api/v2/meetings/M-20261223-AB12/deepseek', { method: 'POST', body: '{}' }), 'M-20261223-AB12', null, {})).status).toBe(401);
    expect((await handleAiRespond(new Request(ORIGIN + '/api/v2/meetings/M-20261223-AB12/respond', { method: 'POST', body: '{"aiId":"chatgpt"}' }), 'M-20261223-AB12', null, {})).status).toBe(401);
    expect((await handleReplyToDecision(new Request(ORIGIN + '/api/v2/meetings/M-20261223-AB12/messages/1/reply', { method: 'POST', body: '{"content":"x"}' }), 'M-20261223-AB12', '1', null, {})).status).toBe(401);
    expect((await handleMcpMeeting(new Request(ORIGIN + MCP_PATH, { method: 'POST', body: ping }), {})).status).toBe(401);
  });
});
