import { H3 } from 'nitro/h3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDb } from './helpers/fake-db';

// The bridge resolves the database through getSqlClient(); route it to an in-memory fake (or to
// "not configured") so no test ever opens a network connection.
const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../services/db/client', async (importActual) => {
  const actual = await importActual<typeof import('../services/db/client')>();
  return {
    ...actual,
    getSqlClient: () => (state.db ? { ok: true, client: state.db } : { ok: false, reason: 'not_configured' }),
  };
});

const { METER_SPECS, meterBefore, outcomeOf } = await import('../server/lib/metering');
const { bridgeVercelHandler } = await import('../server/lib/legacy-bridge.mjs');

type Principal = import('../server/lib/auth/authorize').Principal;
const USER: Principal = { kind: 'user', email: 'owner@example.com', issuedAt: 0, expiresAt: 0 };
const GROK: Principal = { kind: 'machine', name: 'grok' };
const req = (method: string, body?: unknown) => ({ method, headers: {}, url: '/x', body, query: {} });

beforeEach(() => {
  state.db = null;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

describe('route meter plans', () => {
  it('meters only billable requests', () => {
    expect(METER_SPECS.agentsRun.plan(req('GET'), {}, USER)).toBeNull();
    expect(METER_SPECS.agentsRun.plan(req('POST', { prompt: '  ' }), {}, USER)).toBeNull();
    expect(METER_SPECS.agentsRun.plan(req('POST', { prompt: 'hi' }), {}, USER)?.services).toEqual(['deepseek']);
    expect(METER_SPECS.videoCompetitors.plan(req('GET'), {}, USER)?.services).toEqual(['youtube']);
    expect(METER_SPECS.smokeWorker('ANY /api/smoke').plan(req('GET'), {}, USER)?.services).toEqual(['render-worker']);
  });

  it('meters video analysis by the services the URL will touch', () => {
    const plan = (url: string) => METER_SPECS.videoAnalyze.plan(req('POST', { url, title: 't' }), {}, USER)?.services;
    expect(plan('https://www.youtube.com/watch?v=abcdefghijk')).toEqual(['deepseek', 'render-worker', 'youtube']);
    expect(plan('https://www.tiktok.com/@a/video/1')).toEqual(['deepseek', 'render-worker']);
    expect(plan('https://www.douyin.com/video/1')).toEqual(['deepseek']);
    expect(METER_SPECS.videoAnalyze.plan(req('POST', {}), {}, USER)).toBeNull();
  });

  it('maps grok task targets to provider budgets, only for the grok machine caller', () => {
    const body = { task_key: 'task-1', target: 'gemini', mode: 'review_only', prompt: 'synthetic' };
    expect(METER_SPECS.grokTasks.plan(req('POST', body), {}, GROK)).toEqual({ services: ['gemini'], target: 'gemini', taskKey: 'task-1' });
    expect(METER_SPECS.grokTasks.plan(req('POST', { ...body, target: 'chatgpt' }), {}, GROK)?.services).toEqual(['openai']);
    expect(METER_SPECS.grokTasks.plan(req('POST', { ...body, target: 'codex' }), { CODEX_TASK_SERVICE_URL: 'u', CODEX_TASK_SERVICE_TOKEN: 't' }, GROK)?.services).toEqual(['codex-service']);
    // Audited but no quota: wrong caller, execute mode, unknown target.
    expect(METER_SPECS.grokTasks.plan(req('POST', body), {}, USER)?.services).toEqual([]);
    expect(METER_SPECS.grokTasks.plan(req('POST', { ...body, mode: 'execute' }), {}, GROK)?.services).toEqual([]);
    expect(METER_SPECS.grokTasks.plan(req('POST', { ...body, target: 'evil' }), {}, GROK)).toMatchObject({ services: [], target: null });
  });

  it('derives audit status without storing response content', () => {
    expect(outcomeOf(202, { job_id: 'x', status: 'queued' })).toEqual({ status: 'queued', detail: {} });
    expect(outcomeOf(200, { output: 'long text with personal data' })).toEqual({ status: 'succeeded', detail: {} });
    expect(outcomeOf(503, { error: 'target_unavailable', message: 'm' })).toEqual({ status: 'failed', detail: { error: 'target_unavailable' } });
    expect(outcomeOf(502, { error: 'DeepSeek is unavailable; this task did not complete.' })).toEqual({ status: 'failed', detail: {} });
  });
});

describe('meterBefore', () => {
  it('returns 503 and never allows a billable call without a database', async () => {
    const gate = await meterBefore(METER_SPECS.agentsRun, req('POST', { prompt: 'hi' }), USER, {}, { db: { ok: false, reason: 'not_configured' } });
    expect(gate).toMatchObject({ ok: false, status: 503, body: { error: { code: 'database_not_configured' } } });
  });

  it('requires the database for audit-only grok requests too', async () => {
    const gate = await meterBefore(METER_SPECS.grokTasks, req('POST', { target: 'x' }), USER, {}, { db: { ok: false, reason: 'not_configured' } });
    expect(gate).toMatchObject({ ok: false, status: 503 });
  });

  it('writes a task_audit row with target, task_key and status but no prompt', async () => {
    const db = new FakeDb();
    const body = { task_key: 'task-7', target: 'chatgpt', mode: 'review_only', prompt: 'SECRET-PROMPT owner@example.com' };
    const gate = await meterBefore(METER_SPECS.grokTasks, req('POST', body), GROK, {}, { db: { ok: true, client: db } });
    expect(gate?.ok).toBe(true);
    if (gate?.ok) await gate.finish(202, { job_id: 'j', status: 'queued' });
    expect(db.audit).toHaveLength(1);
    expect(db.audit[0]).toMatchObject({
      workspace_id: 'moltiai',
      route: 'POST /api/grok/tasks',
      services: ['openai'],
      target: 'chatgpt',
      task_key: 'task-7',
      status: 'queued',
      http_status: 202,
      actor_kind: 'machine',
    });
    expect(JSON.stringify(db.audit) + JSON.stringify(db.queries)).not.toMatch(/SECRET-PROMPT|owner@example\.com/);
  });

  it('refuses without a principal (workspace is never taken from the client)', async () => {
    const gate = await meterBefore(METER_SPECS.agentsRun, req('POST', { prompt: 'hi', workspaceId: 'attacker' }), null, {}, { db: { ok: true, client: new FakeDb() } });
    expect(gate).toMatchObject({ ok: false, status: 401 });
  });
});

describe('route directory hygiene', () => {
  it('keeps helper modules out of server/api (Nitro registers every file there as a route)', async () => {
    const { readdirSync } = await import('node:fs');
    const files = readdirSync('server/api', { recursive: true, encoding: 'utf8' });
    expect(files.filter((f) => /(^|[\\/])_[^\\/]*$/.test(f) || f.endsWith('.d.mts'))).toEqual([]);
  });
});

describe('bridge integration (h3)', () => {
  function app(handler: (req: unknown, res: { status(c: number): { json(v: unknown): unknown } }) => unknown) {
    const h3 = new H3();
    h3.use((event, next) => {
      (event.context as { auth?: Principal }).auth = USER;
      return next();
    });
    h3.post('/api/agents/run', bridgeVercelHandler(handler, { meter: METER_SPECS.agentsRun }));
    return h3;
  }
  const post = (h3: H3, prompt = 'hello') =>
    h3.request('http://127.0.0.1/api/agents/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt }) });

  it('returns 503 without calling the AI handler when DATABASE_URL is missing', async () => {
    const handler = vi.fn((_req, res) => res.status(200).json({ output: 'x' }));
    const res = await post(app(handler));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, error: { code: 'database_not_configured' } });
    expect(handler).not.toHaveBeenCalled();
  });

  it('counts, audits and then blocks with 429 at the limit', async () => {
    vi.stubEnv('BUDGET_DEEPSEEK_DAILY', '2');
    const db = new FakeDb();
    state.db = db;
    const handler = vi.fn((_req, res) => res.status(200).json({ output: 'ok', provider: 'deepseek' }));
    const h3 = app(handler);
    expect((await post(h3)).status).toBe(200);
    expect((await post(h3)).status).toBe(200);
    const blocked = await post(h3);
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ error: { code: 'budget_exceeded', message: '已達免費額度上限，需要 Michael 核准。' } });
    expect(handler).toHaveBeenCalledTimes(2);
    expect(db.audit.map((r) => r.status)).toEqual(['succeeded', 'succeeded', 'blocked_budget']);
  });
});
