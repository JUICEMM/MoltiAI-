import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { H3 } from 'nitro/h3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE } from '../../server/lib/auth/config';
import { createSessionToken } from '../../server/lib/auth/session';
import { handleLeads } from '../../server/lib/leads/handler';
import { assertReadOnlyRequest, generateAccessTokenUrl, readFromSheets, resetLeadSourceCache, resolveLeadSource, SHEETS_READONLY_SCOPES, STS_URL } from '../../server/lib/leads/source';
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

describe('無金鑰模式（Vercel OIDC → Google Workload Identity Federation）', () => {
  afterEach(() => resetLeadSourceCache());

  const SA = 'reader-test@demo-project-123.iam.gserviceaccount.com';
  const PROVIDER = '//iam.googleapis.com/projects/123456789/locations/global/workloadIdentityPools/vercel/providers/vercel';
  const ENV = { LEADS_SPREADSHEET_ID: 'leadsId', CRM_SPREADSHEET_ID: 'crmId', LEADS_SHEETS_SA_EMAIL: SA, LEADS_GCP_WIF_PROVIDER: PROVIDER };

  function fakeGoogle() {
    const calls: { method: string; url: string; auth: string | null; body: string }[] = [];
    const fake = async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, url, auth: new Headers(init?.headers).get('authorization'), body: typeof init?.body === 'string' ? init.body : '' });
      if (url === STS_URL) return Response.json({ access_token: 'federated-token', token_type: 'Bearer', expires_in: 3600 });
      if (url.startsWith('https://iamcredentials')) return Response.json({ accessToken: 'sa-readonly-token', expireTime: '2026-12-16T09:00:00Z' });
      if (url.includes('/drive/v3/')) return Response.json({ modifiedTime: '2026-12-16T05:01:00.000Z' });
      if (url.includes('leadsId')) return Response.json({ valueRanges: [{ values: TABLE }] });
      return Response.json({ valueRanges: [{ values: [['公司名稱', '階段'], ['甲測試局', '成交']] }, { values: [] }] });
    };
    return { calls, fake };
  }

  it('沒有金鑰、有提供者設定時選無金鑰模式；有金鑰時仍用金鑰模式', () => {
    expect(resolveLeadSource(ENV).mode).toBe('sheets-wif');
    expect(resolveLeadSource({ ...ENV, LEADS_SHEETS_SA_PRIVATE_KEY: 'pem' }).mode).toBe('sheets');
  });

  it('提供者或服務帳戶格式不符時不啟用，只回變數名稱', () => {
    const bad = resolveLeadSource({ ...ENV, LEADS_GCP_WIF_PROVIDER: 'https://evil.example/x' });
    expect(bad.mode).toBe('not-configured');
    if (bad.mode === 'not-configured') expect(bad.missing.join()).toContain('LEADS_GCP_WIF_PROVIDER');
    expect(resolveLeadSource({ ...ENV, LEADS_SHEETS_SA_EMAIL: 'someone@gmail.com' }).mode).toBe('not-configured');
  });

  it('只發出 STS 交換、generateAccessToken 與 GET；最後的權杖只有 readonly scope', async () => {
    const source = resolveLeadSource(ENV);
    if (source.mode !== 'sheets-wif') throw new Error('expected wif');
    const { calls, fake } = fakeGoogle();
    const data = await readFromSheets(source, { fetch: fake, oidcToken: 'vercel-oidc-jwt', now: new Date('2026-12-16T07:00:00Z') });
    expect(data.leads).toEqual(TABLE);
    const posts = calls.filter((c) => c.method !== 'GET');
    expect(posts.map((c) => c.url)).toEqual([STS_URL, generateAccessTokenUrl(SA)]);
    const sts = new URLSearchParams(posts[0].body);
    expect(sts.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:token-exchange');
    expect(sts.get('audience')).toBe(PROVIDER);
    expect(sts.get('subject_token_type')).toBe('urn:ietf:params:oauth:token-type:jwt');
    expect(sts.get('subject_token')).toBe('vercel-oidc-jwt');
    expect(posts[1].auth).toBe('Bearer federated-token');
    expect(JSON.parse(posts[1].body).scope).toEqual([...SHEETS_READONLY_SCOPES]);
    // 聯合權杖只送去 IAM Credentials；讀表一律用服務帳戶的唯讀權杖。
    for (const c of calls.filter((x) => x.method === 'GET')) expect(c.auth).toBe('Bearer sa-readonly-token');
    // 權杖未過期時不再交換。
    await readFromSheets(source, { fetch: fake, oidcToken: 'vercel-oidc-jwt', now: new Date('2026-12-16T07:30:00Z') });
    expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(2);
  });

  it('沒有 OIDC 權杖時讀取失敗，不發任何請求', async () => {
    const source = resolveLeadSource(ENV);
    if (source.mode !== 'sheets-wif') throw new Error('expected wif');
    const { calls, fake } = fakeGoogle();
    await expect(readFromSheets(source, { fetch: fake, oidcToken: null })).rejects.toThrow(/OIDC/);
    expect(calls).toHaveLength(0);
  });

  it('handler 從請求標頭取 OIDC 權杖，沒有標頭時用 VERCEL_OIDC_TOKEN', async () => {
    const { calls, fake } = fakeGoogle();
    const res = await handleLeads('GET', USER, { ...ENV, VERCEL_ENV: 'preview', VERCEL_OIDC_TOKEN: 'env-oidc' }, { fetch: fake });
    expect(res.status).toBe(200);
    expect(new URLSearchParams(calls[0].body).get('subject_token')).toBe('env-oidc');
    resetLeadSourceCache();
    const second = fakeGoogle();
    await handleLeads('GET', USER, { ...ENV, VERCEL_OIDC_TOKEN: 'env-oidc' }, { fetch: second.fake, oidcToken: 'header-oidc' });
    expect(new URLSearchParams(second.calls[0].body).get('subject_token')).toBe('header-oidc');
  });

  it('沒有 OIDC 權杖時 handler 回 502，不外洩細節', async () => {
    const { fake } = fakeGoogle();
    const res = await handleLeads('GET', USER, { ...ENV, VERCEL_ENV: 'preview' }, { fetch: fake });
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain('OIDC');
  });

  it('守門只放行確切的 STS 與 generateAccessToken 網址', () => {
    expect(() => assertReadOnlyRequest(STS_URL, 'POST')).not.toThrow();
    expect(() => assertReadOnlyRequest(generateAccessTokenUrl(SA), 'POST')).not.toThrow();
    for (const [method, url] of [
      ['GET', STS_URL],
      ['POST', `${STS_URL}?x=1`],
      ['POST', 'https://sts.googleapis.com/v1beta/token'],
      ['GET', generateAccessTokenUrl(SA)],
      ['POST', `${generateAccessTokenUrl(SA)}?alt=json`],
      ['POST', `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${SA}:signJwt`],
      ['POST', `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${SA}:signBlob`],
      ['POST', 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/x@gmail.com:generateAccessToken'],
      ['POST', `https://iam.googleapis.com/v1/projects/-/serviceAccounts/${SA}/keys`],
      ['POST', `https://evil.example/v1/projects/-/serviceAccounts/${SA}:generateAccessToken`],
    ] as const) expect(() => assertReadOnlyRequest(url, method)).toThrow(/blocked/);
  });
});
