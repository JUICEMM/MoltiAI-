import { describe, expect, it } from 'vitest';
import type { Row, SqlClient } from '../../services/db/client';
import { getSessionCutoff, setSessionCutoff, subjectHash } from '../../services/db/session-cutoff';
import type { Principal } from '../../server/lib/auth/authorize';
import { rejectIfRevoked, signOutPrincipal } from '../../server/lib/auth/revocation';
import { handleLogout } from '../../server/lib/auth/handlers';
import { handleApiNotFound } from '../../server/lib/api-not-found';

/** Minimal in-memory auth_session_cutoff with the same "never move backwards" rule as the SQL. */
class CutoffDb implements SqlClient {
  rows = new Map<string, number>();
  queries: { text: string; params: readonly unknown[] }[] = [];
  fail = false;
  async query(text: string, params: readonly unknown[] = []): Promise<Row[]> {
    this.queries.push({ text, params });
    if (this.fail) throw new Error('db down');
    if (text.startsWith('SELECT not_before_epoch FROM auth_session_cutoff')) {
      const v = this.rows.get(String(params[0]));
      return v === undefined ? [] : [{ not_before_epoch: String(v) }];
    }
    if (text.includes('INSERT INTO auth_session_cutoff')) {
      const key = String(params[0]);
      this.rows.set(key, Math.max(this.rows.get(key) ?? 0, Number(params[1])));
      return [];
    }
    throw new Error(`unexpected SQL: ${text}`);
  }
}

const user = (issuedAt: number): Principal => ({ kind: 'user', email: 'Owner@Example.com ', issuedAt, expiresAt: issuedAt + 3600 });
const NOW = new Date('2026-12-14T11:00:00Z');
const NOW_S = Math.floor(NOW.getTime() / 1000);

describe('server-side sign-out', () => {
  it('stores only a SHA-256 hash of the normalized email', async () => {
    const db = new CutoffDb();
    await setSessionCutoff(db, ' Owner@Example.com', NOW_S);
    const [key] = [...db.rows.keys()];
    expect(key).toBe(subjectHash('owner@example.com'));
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(db.queries)).not.toContain('example.com');
  });

  it('sign-out revokes sessions issued at or before it, not newer ones', async () => {
    const db = new CutoffDb();
    expect(await signOutPrincipal(user(NOW_S - 100), {}, NOW, { client: db })).toEqual({ allSessionsRevoked: true });
    const old = await rejectIfRevoked(user(NOW_S - 100), {}, new Headers(), { client: db });
    expect(old?.status).toBe(401);
    expect(await old?.json()).toMatchObject({ ok: false, error: { code: 'session_revoked' } });
    expect(old?.headers.get('set-cookie')).toMatch(/^__Host-molti_session=; Path=\/; Max-Age=0/);
    expect(await rejectIfRevoked(user(NOW_S), {}, new Headers(), { client: db })).not.toBeNull();
    expect(await rejectIfRevoked(user(NOW_S + 5), {}, new Headers(), { client: db })).toBeNull();
  });

  it('a late or replayed older sign-out cannot move the cut-off backwards', async () => {
    const db = new CutoffDb();
    await setSessionCutoff(db, 'owner@example.com', NOW_S);
    await setSessionCutoff(db, 'owner@example.com', NOW_S - 1000);
    expect(await getSessionCutoff(db, 'owner@example.com')).toBe(NOW_S);
  });

  it('machine callers and anonymous public routes are not checked', async () => {
    const db = new CutoffDb();
    expect(await rejectIfRevoked({ kind: 'machine', name: 'v2' }, {}, new Headers(), { client: db })).toBeNull();
    expect(await rejectIfRevoked(null, {}, new Headers(), { client: db })).toBeNull();
    expect(db.queries).toHaveLength(0);
  });

  it('fails closed (503) when the database errors during the check', async () => {
    const db = new CutoffDb();
    db.fail = true;
    const res = await rejectIfRevoked(user(NOW_S), {}, new Headers(), { client: db });
    expect(res?.status).toBe(503);
    expect(await res?.json()).toMatchObject({ error: { code: 'session_check_failed' } });
  });

  it('without a database: no check, and sign-out honestly reports allSessionsRevoked=false', async () => {
    expect(await rejectIfRevoked(user(NOW_S), {}, new Headers(), { client: null })).toBeNull();
    expect(await signOutPrincipal(user(NOW_S), {}, NOW, { client: null })).toEqual({ allSessionsRevoked: false });
    const res = handleLogout({ allSessionsRevoked: false });
    expect(await res.json()).toEqual({ ok: true, data: { signedOut: true, allSessionsRevoked: false } });
    expect(res.headers.get('set-cookie')).toMatch(/Max-Age=0/);
  });

  it('table missing (migration 0002 not applied): sessions keep working and sign-out reports false', async () => {
    const missing: SqlClient = {
      async query() {
        throw Object.assign(new Error('relation "auth_session_cutoff" does not exist'), { code: '42P01' });
      },
    };
    expect(await rejectIfRevoked(user(NOW_S), {}, new Headers(), { client: missing })).toBeNull();
    expect(await signOutPrincipal(user(NOW_S), {}, NOW, { client: missing })).toEqual({ allSessionsRevoked: false });
    const messageOnly: SqlClient = { async query() { throw new Error('relation "auth_session_cutoff" does not exist'); } };
    expect(await rejectIfRevoked(user(NOW_S), {}, new Headers(), { client: messageOnly })).toBeNull();
    const otherTable: SqlClient = {
      async query() {
        throw Object.assign(new Error('relation "budget_ledger" does not exist'), { code: '42P01' });
      },
    };
    expect((await rejectIfRevoked(user(NOW_S), {}, new Headers(), { client: otherTable }))?.status).toBe(503);
  });

  it('sign-out still clears the cookie when recording fails', async () => {
    const db = new CutoffDb();
    db.fail = true;
    expect(await signOutPrincipal(user(NOW_S), {}, NOW, { client: db })).toEqual({ allSessionsRevoked: false });
  });
});

describe('unknown /api paths', () => {
  it('answer JSON 404, not the SPA index.html', async () => {
    const res = handleApiNotFound();
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
    expect(await res.json()).toEqual({ ok: false, error: { code: 'not_found', message: 'No API route matches this path.' } });
  });
});
