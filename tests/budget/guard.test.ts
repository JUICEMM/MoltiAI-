import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DbAccess } from '../../services/db/client';
import { checkBudget, recordOutcome, type BudgetRequest } from '../../services/budget/guard';
import { BUDGET_EXCEEDED_MESSAGE, DEFAULT_LIMITS, envVarName, resolveLimits } from '../../services/budget/limits';
import { taipeiDay, taipeiMonthStart } from '../../services/budget/time';
import { FakeDb } from '../helpers/fake-db';

const NOW = new Date('2026-12-10T04:00:00.000Z');
const REQ: BudgetRequest = {
  workspaceId: 'ws-test',
  route: 'POST /api/agents/run',
  services: ['deepseek'],
  target: null,
  taskKey: null,
  actorKind: 'user',
};
const access = (db: FakeDb): DbAccess => ({ ok: true, client: db });

afterEach(() => vi.restoreAllMocks());

describe('budget limits settings', () => {
  it('uses conservative built-in defaults when nothing is configured', () => {
    expect(resolveLimits({}, 'deepseek')).toEqual(DEFAULT_LIMITS.deepseek);
    expect(DEFAULT_LIMITS.anthropic).toEqual({ daily: 10, monthly: 100 });
    expect(DEFAULT_LIMITS.muse).toEqual({ daily: 20, monthly: 200 });
    expect(resolveLimits({}, 'anthropic')).toEqual({ daily: 10, monthly: 100 });
    expect(resolveLimits({}, 'muse')).toEqual({ daily: 20, monthly: 200 });
  });

  it('accepts per-service overrides and ignores invalid values', () => {
    expect(envVarName('render-worker', 'daily')).toBe('BUDGET_RENDER_WORKER_DAILY');
    expect(resolveLimits({ BUDGET_DEEPSEEK_DAILY: '5', BUDGET_DEEPSEEK_MONTHLY: '0' }, 'deepseek')).toEqual({ daily: 5, monthly: 0 });
    for (const bad of ['-1', '1.5', 'abc', 'Infinity', '9999999', '']) {
      expect(resolveLimits({ BUDGET_DEEPSEEK_DAILY: bad }, 'deepseek').daily).toBe(DEFAULT_LIMITS.deepseek.daily);
    }
  });

  it('lets the global default lower but never raise a built-in default', () => {
    expect(resolveLimits({ BUDGET_DEFAULT_DAILY: '3' }, 'deepseek').daily).toBe(3);
    expect(resolveLimits({ BUDGET_DEFAULT_DAILY: '5000' }, 'deepseek').daily).toBe(DEFAULT_LIMITS.deepseek.daily);
  });

  it('counts by Asia/Taipei calendar day and month', () => {
    expect(taipeiDay(new Date('2026-12-31T15:59:59.000Z'))).toBe('2026-12-31');
    expect(taipeiDay(new Date('2026-12-31T16:00:00.000Z'))).toBe('2027-01-01');
    expect(taipeiMonthStart(new Date('2026-12-31T16:00:00.000Z'))).toBe('2027-01-01');
  });
});

describe('checkBudget', () => {
  it('fails closed with 503 when DATABASE_URL is not configured', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const decision = await checkBudget({ ok: false, reason: 'not_configured' }, {}, REQ, NOW);
    expect(decision).toMatchObject({ ok: false, status: 503, code: 'database_not_configured' });
    expect(!decision.ok && decision.message).toContain('DATABASE_URL');
  });

  it('counts every allowed call', async () => {
    const db = new FakeDb();
    for (let i = 1; i <= 3; i++) {
      const decision = await checkBudget(access(db), {}, REQ, NOW);
      expect(decision.ok).toBe(true);
      expect(decision.ok && decision.usage[0].totals).toEqual({ daily: i, monthly: i });
    }
    expect(db.counters.get('ws-test|deepseek|2026-12-10')).toBe(3);
  });

  it('rejects with 429 once the daily limit is reached and writes a blocked_budget audit row', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const db = new FakeDb();
    const env = { BUDGET_DEEPSEEK_DAILY: '2' };
    expect((await checkBudget(access(db), env, REQ, NOW)).ok).toBe(true);
    expect((await checkBudget(access(db), env, REQ, NOW)).ok).toBe(true);
    const blocked = await checkBudget(access(db), env, REQ, NOW);
    expect(blocked).toEqual({ ok: false, status: 429, code: 'budget_exceeded', message: BUDGET_EXCEEDED_MESSAGE });
    expect(db.counters.get('ws-test|deepseek|2026-12-10')).toBe(2);
    expect(db.audit).toHaveLength(1);
    expect(db.audit[0]).toMatchObject({
      workspace_id: 'ws-test',
      status: 'blocked_budget',
      http_status: 429,
      detail: { service: 'deepseek', period: 'daily', limit: 2, used: 2 },
    });
  });

  it('rejects once the monthly limit is reached, even on a new day', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const db = new FakeDb();
    const env = { BUDGET_DEEPSEEK_MONTHLY: '1' };
    expect((await checkBudget(access(db), env, REQ, NOW)).ok).toBe(true);
    const nextDay = new Date('2026-12-11T04:00:00.000Z');
    expect(await checkBudget(access(db), env, REQ, nextDay)).toMatchObject({ ok: false, status: 429 });
    expect(db.audit[0].detail).toMatchObject({ period: 'monthly', limit: 1, used: 1 });
  });

  it('does not consume other services when one of them is exhausted', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const db = new FakeDb();
    const req: BudgetRequest = { ...REQ, services: ['deepseek', 'youtube'] };
    const decision = await checkBudget(access(db), { BUDGET_YOUTUBE_DAILY: '0' }, req, NOW);
    expect(decision).toMatchObject({ ok: false, status: 429 });
    expect(db.counters.size).toBe(0);
  });

  it('warns at 80% of a limit', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const db = new FakeDb();
    const env = { BUDGET_DEEPSEEK_DAILY: '5' };
    for (let i = 0; i < 3; i++) await checkBudget(access(db), env, REQ, NOW);
    const fourth = await checkBudget(access(db), env, REQ, NOW);
    expect(fourth.ok && fourth.warnings).toEqual(['deepseek']);
  });

  it('fails closed with 503 when the database errors', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const db = new FakeDb();
    db.failWith = new Error('connection refused');
    expect(await checkBudget(access(db), {}, REQ, NOW)).toMatchObject({ ok: false, status: 503, code: 'budget_check_failed' });
  });

  it('records the outcome of an allowed call', async () => {
    const db = new FakeDb();
    expect(await recordOutcome(db, REQ, { status: 'succeeded', httpStatus: 200 }, NOW)).toBe(true);
    expect(db.audit[0]).toMatchObject({ route: 'POST /api/agents/run', services: ['deepseek'], status: 'succeeded' });
  });
});
