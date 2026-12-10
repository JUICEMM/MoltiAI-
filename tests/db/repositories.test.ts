import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { getSqlClient, readDatabaseUrl, resetSqlClientCache, type SqlClient } from '../../services/db/client';
import { insertTaskAudit, listRecentTaskAudit } from '../../services/db/task-audit';
import { getUsage, reserveUsage } from '../../services/db/usage-counters';
import { listMigrationFiles, splitSqlStatements } from '../../scripts/db-migrate.mjs';
import { FakeDb } from '../helpers/fake-db';

const KEY = { workspaceId: 'ws-test', service: 'deepseek', day: '2026-12-10', monthStart: '2026-12-01' };

describe('DATABASE_URL handling', () => {
  it('treats missing, blank and non-postgres values as not configured', () => {
    expect(readDatabaseUrl({})).toBeNull();
    expect(readDatabaseUrl({ DATABASE_URL: '   ' })).toBeNull();
    expect(readDatabaseUrl({ DATABASE_URL: 'https://example.test/db' })).toBeNull();
    expect(readDatabaseUrl({ DATABASE_URL: 'not a url' })).toBeNull();
    expect(readDatabaseUrl({ DATABASE_URL: 'postgresql://u:p@db.example.test/app' })).toBe('postgresql://u:p@db.example.test/app');
  });

  it('returns not_configured without creating a client, and caches the client per URL', () => {
    resetSqlClientCache();
    const factory = vi.fn((): SqlClient => new FakeDb());
    expect(getSqlClient({}, factory)).toEqual({ ok: false, reason: 'not_configured' });
    expect(factory).not.toHaveBeenCalled();
    const env = { DATABASE_URL: 'postgres://u:p@db.example.test/app' };
    const a = getSqlClient(env, factory);
    const b = getSqlClient(env, factory);
    expect(a.ok && b.ok && a.client === b.client).toBe(true);
    expect(factory).toHaveBeenCalledTimes(1);
    resetSqlClientCache();
  });
});

describe('task_audit repository', () => {
  it('writes one parameterised row with workspace_id and clips long values', async () => {
    const db = new FakeDb();
    await insertTaskAudit(db, {
      workspaceId: 'ws-test',
      route: 'POST /api/grok/tasks',
      services: ['openai'],
      target: 'chatgpt',
      taskKey: 'k'.repeat(300),
      status: 'queued',
      httpStatus: 202,
      actorKind: 'machine',
      occurredAt: new Date('2026-12-10T01:02:03.000Z'),
    });
    expect(db.audit).toHaveLength(1);
    expect(db.audit[0]).toMatchObject({
      workspace_id: 'ws-test',
      occurred_at: '2026-12-10T01:02:03.000Z',
      target: 'chatgpt',
      status: 'queued',
      http_status: 202,
      actor_kind: 'machine',
      detail: {},
    });
    expect(db.audit[0].task_key).toHaveLength(200);
    // Values are passed as parameters, never interpolated into SQL text.
    expect(db.queries[0].text).not.toContain('ws-test');
  });

  it('lists recent rows scoped to one workspace', async () => {
    const db = new FakeDb();
    const base = { route: 'r', services: [], target: null, taskKey: null, httpStatus: 200, actorKind: 'user' as const };
    await insertTaskAudit(db, { ...base, workspaceId: 'ws-a', status: 'one' });
    await insertTaskAudit(db, { ...base, workspaceId: 'ws-b', status: 'other' });
    await insertTaskAudit(db, { ...base, workspaceId: 'ws-a', status: 'two' });
    const rows = await listRecentTaskAudit(db, 'ws-a', 10);
    expect(rows.map((r) => r.status)).toEqual(['two', 'one']);
    expect(rows.every((r) => r.workspaceId === 'ws-a')).toBe(true);
  });
});

describe('usage_counters repository', () => {
  it('accumulates daily and monthly counts', async () => {
    const db = new FakeDb();
    for (let i = 0; i < 3; i++) await reserveUsage(db, KEY, { daily: 10, monthly: 100 });
    await reserveUsage(db, { ...KEY, day: '2026-12-09' }, { daily: 10, monthly: 100 });
    expect(await getUsage(db, KEY)).toEqual({ daily: 3, monthly: 4 });
  });

  it('refuses a reservation at the daily or monthly limit and does not increment', async () => {
    const db = new FakeDb();
    expect((await reserveUsage(db, KEY, { daily: 1, monthly: 100 })).allowed).toBe(true);
    const refused = await reserveUsage(db, KEY, { daily: 1, monthly: 100 });
    expect(refused).toEqual({ allowed: false, totals: { daily: 1, monthly: 1 } });
    expect((await reserveUsage(db, { ...KEY, day: '2026-12-11' }, { daily: 5, monthly: 1 })).allowed).toBe(false);
    expect((await reserveUsage(db, KEY, { daily: 0, monthly: 0 })).allowed).toBe(false);
  });

  it('enforces the daily limit inside the INSERT … ON CONFLICT statement', async () => {
    const db = new FakeDb();
    await reserveUsage(db, KEY, { daily: 2, monthly: 9 });
    const sql = db.queries[0].text;
    expect(sql).toMatch(/ON CONFLICT \(workspace_id, service, usage_date\)/);
    expect(sql).toMatch(/WHERE u\.count < \$5/);
    expect(db.queries[0].params).toEqual(['ws-test', 'deepseek', '2026-12-10', '2026-12-01', 2, 9]);
  });
});

describe('migrations', () => {
  it('ships 0001 with both tables, workspace_id columns and no seed data', async () => {
    expect(await listMigrationFiles()).toContain('0001_task_audit_usage_counters.sql');
    const sql = readFileSync('migrations/0001_task_audit_usage_counters.sql', 'utf8');
    const statements = splitSqlStatements(sql);
    expect(statements.some((s) => s.startsWith('CREATE TABLE IF NOT EXISTS task_audit'))).toBe(true);
    expect(statements.some((s) => s.startsWith('CREATE TABLE IF NOT EXISTS usage_counters'))).toBe(true);
    expect(statements.filter((s) => s.startsWith('CREATE TABLE')).every((s) => s.includes('schema_migrations') || s.includes('workspace_id text NOT NULL'))).toBe(true);
    expect(statements.some((s) => /^INSERT/i.test(s))).toBe(false);
  });

  it('splits statements and strips comments', () => {
    expect(splitSqlStatements('-- c\nSELECT 1;\n\nSELECT 2; -- tail\n')).toEqual(['SELECT 1', 'SELECT 2']);
    expect(() => splitSqlStatements('CREATE FUNCTION f() AS $$ x $$;')).toThrow();
  });
});
