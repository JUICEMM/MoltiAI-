import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { H3 } from 'nitro/h3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE } from '../../server/lib/auth/config';
import { createSessionToken } from '../../server/lib/auth/session';
import { handleLeads } from '../../server/lib/leads/handler';
import { assertReadOnlyRequest, readFromSheets, resetLeadSourceCache, resolveLeadSource, SHEETS_READONLY_SCOPES } from '../../server/lib/leads/source';
import authMiddleware from '../../server/middleware/00.auth';
import leadsRoute from '../../server/api/v2/leads.get';

// 合成測試用密鑰與資料，不碰任何真實服務。
const SECRET = 'test-session-secret-0123456789abcdef-xyz';
const USER = { kind: 'user', email: 'owner@example.com', issuedAt: 0, expiresAt: 0 } as const;
const TABLE = [['單位', '公開商務 Email'], ['甲測試局', 'a@a.test']];

function snapshotFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'leads-'));
  const file = join(dir, 'snap.json');
  writeFileSync(file, JSON.stringify({ generatedAt: '2026-12-16T05:00:00.000Z', leads: TABLE, crm: [['公司名稱', '階段'], ['甲測試局', '成交']] }));
  return file;
}

describe('GET /api/v2/leads 權限與唯讀', () => {
  beforeEach(() => {
    vi.stubEnv('SESSION_SECRET', SECRET);
    vi.stubEnv('AUTH_ALLOWLIST', 'owner@example.com');
    vi.stubEnv('VERCEL_ENV', '');
    vi.stubEnv('VERCEL', '');
    vi.stubEnv('LEADS_SNAPSHOT_FILE', snapshotFile());
  });
  afterEach(() => vi.unstubAllEnvs());

  const app = () => {
    const h3 = new H3();
    h3.use(authMiddleware);
    h3.get('/api/v2/leads', leadsRoute);
    return h3;
  };
  const call = (init?: RequestInit) => app().request('http://127.0.0.1:3000/api/v2/leads', init);

  it('未登入 401', async () => {
    expect((await call()).status).toBe(401);
  });

  it('不在授權名單的帳號 403', async () => {
    const res = await call({ headers: { cookie: `${SESSION_COOKIE}=${createSessionToken('stranger@example.com', SECRET)}` } });
    expect(res.status).toBe(403);
  });

  it('授權使用者拿到資料，且每次重新讀取（更新快照後立刻看得到）', async () => {
    const cookie = `${SESSION_COOKIE}=${createSessionToken('owner@example.com', SECRET)}`;
    const first = await call({ headers: { cookie } });
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-store');
    const body = (await first.json()) as { data: { readOnly: boolean; leads: { name: string }[]; source: { leadsUpdatedAt: string }; crm: { total: number } } };
    expect(body.data.readOnly).toBe(true);
    expect(body.data.leads.map((l) => l.name)).toEqual(['甲測試局']);
    expect(body.data.source.leadsUpdatedAt).toBe('2026-12-16T05:00:00.000Z');

    writeFileSync(process.env.LEADS_SNAPSHOT_FILE as string, JSON.stringify({ generatedAt: '2026-12-17T01:00:00.000Z', leads: [...TABLE, ['乙測試局', '']] }));
    const second = (await (await call({ headers: { cookie } })).json()) as typeof body;
    expect(second.data.leads).toHaveLength(2);
    expect(second.data.source.leadsUpdatedAt).toBe('2026-12-17T01:00:00.000Z');
  });

  it('沒有 POST／PUT／DELETE 路由：寫入方法不會成功', async () => {
    const cookie = `${SESSION_COOKIE}=${createSessionToken('owner@example.com', SECRET)}`;
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await call({ method, headers: { cookie, origin: 'http://127.0.0.1:3000' } });
      expect(res.status).not.toBe(200);
    }
    expect((await handleLeads('POST', USER, {})).status).toBe(405);
  });

  it('機器權杖不能讀（只給登入使用者）', async () => {
    expect((await handleLeads('GET', { kind: 'machine', name: 'v2' }, {})).status).toBe(403);
    expect((await handleLeads('GET', null, {})).status).toBe(403);
  });

  it('沒設定資料來源時回 503 並只列變數名稱', async () => {
    const res = await handleLeads('GET', USER, { VERCEL_ENV: 'production', LEADS_SNAPSHOT_FILE: '/tmp/x.json' });
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).toContain('LEADS_SHEETS_SA_PRIVATE_KEY');
  });

  it('Preview 部署不會使用本機快照', async () => {
    const res = await handleLeads('GET', USER, { VERCEL_ENV: 'preview', LEADS_SNAPSHOT_FILE: process.env.LEADS_SNAPSHOT_FILE });
    expect(res.status).toBe(503);
  });

  it('清單沒有「單位」表頭時回 502，不顯示成 0 家', async () => {
    const res = await handleLeads('GET', USER, {}, { read: async () => ({ kind: 'snapshot', leads: [['名稱'], ['甲測試局']], crm: null, pool: null, leadsUpdatedAt: null, crmUpdatedAt: null }) });
    expect(res.status).toBe(502);
  });

  it('讀取失敗回 502，不外洩錯誤細節', async () => {
    const res = await handleLeads('GET', USER, {}, { read: async () => { throw new Error('internal detail /secret/path'); } });
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain('secret');
  });
});

describe('Google 試算表讀取只用唯讀權限', () => {
  afterEach(() => resetLeadSourceCache());

  it('scope 全是 readonly', () => {
    for (const scope of SHEETS_READONLY_SCOPES) expect(scope).toMatch(/readonly$/);
  });

  it.each([
    ['POST', 'https://sheets.googleapis.com/v4/spreadsheets/abc/values:batchUpdate'],
    ['PUT', 'https://sheets.googleapis.com/v4/spreadsheets/abc/values/A1'],
    ['POST', 'https://sheets.googleapis.com/v4/spreadsheets/abc/values/A1:append'],
    ['POST', 'https://sheets.googleapis.com/v4/spreadsheets/abc:batchUpdate'],
    ['POST', 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'],
    ['POST', 'https://gmail.googleapis.com/gmail/v1/users/me/drafts'],
    ['GET', 'https://evil.example/v4/spreadsheets/abc/values:batchGet'],
    ['PATCH', 'https://www.googleapis.com/drive/v3/files/abc?fields=modifiedTime'],
  ])('擋下 %s %s', (method, url) => {
    expect(() => assertReadOnlyRequest(url, method)).toThrow(/blocked/);
  });

  it('放行讀取用的 GET', () => {
    expect(() => assertReadOnlyRequest('https://sheets.googleapis.com/v4/spreadsheets/abc_1-x/values:batchGet?ranges=x', 'GET')).not.toThrow();
    expect(() => assertReadOnlyRequest('https://www.googleapis.com/drive/v3/files/abc?fields=modifiedTime', 'GET')).not.toThrow();
  });

  it('readFromSheets 只發出 token 交換與 GET，並帶回最後更新時間', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const source = resolveLeadSource({ LEADS_SPREADSHEET_ID: 'leadsId', CRM_SPREADSHEET_ID: 'crmId', LEADS_SHEETS_SA_EMAIL: 'sa@test.iam', LEADS_SHEETS_SA_PRIVATE_KEY: pem.replace(/\n/g, '\\n') });
    expect(source.mode).toBe('sheets');
    if (source.mode !== 'sheets') return;
    const calls: string[] = [];
    const fake = async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${new URL(url).pathname}`);
      if (url.startsWith('https://oauth2')) return Response.json({ access_token: 't', expires_in: 3600 });
      if (url.includes('/drive/v3/')) return Response.json({ modifiedTime: '2026-12-16T05:01:00.000Z' });
      if (url.includes('leadsId')) return Response.json({ valueRanges: [{ values: TABLE }] });
      return Response.json({ valueRanges: [{ values: [['公司名稱', '階段'], ['甲測試局', '成交']] }, { values: [] }] });
    };
    const data = await readFromSheets(source, { fetch: fake });
    expect(data.leads).toEqual(TABLE);
    expect(data.leadsUpdatedAt).toBe('2026-12-16T05:01:00.000Z');
    expect(calls.filter((c) => !c.startsWith('GET '))).toEqual(['POST /token']);
  });
});
