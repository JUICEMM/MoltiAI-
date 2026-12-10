// Postgres access (Neon). Only the variable *name* DATABASE_URL is read here; its value is never logged
// or returned. A missing or malformed value means "not configured" and callers must fail closed.

import { neon } from '@neondatabase/serverless';

export type Env = Readonly<Record<string, string | undefined>>;
export type Row = Record<string, unknown>;

/** Minimal query interface so repositories can be unit-tested with an in-memory fake. */
export interface SqlClient {
  query(text: string, params?: readonly unknown[]): Promise<Row[]>;
}

export const DATABASE_URL_VAR = 'DATABASE_URL';

export function readDatabaseUrl(env: Env): string | null {
  const raw = env[DATABASE_URL_VAR]?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'postgres:' || url.protocol === 'postgresql:' ? raw : null;
  } catch {
    return null;
  }
}

/** Neon serverless HTTP driver: one HTTPS request per query, no TCP pool to manage in Vercel Functions. */
export function createNeonSqlClient(databaseUrl: string): SqlClient {
  const sql = neon(databaseUrl);
  return {
    async query(text, params = []) {
      return (await sql.query(text, [...params])) as Row[];
    },
  };
}

let cached: { url: string; client: SqlClient } | null = null;

export type DbAccess = { ok: true; client: SqlClient } | { ok: false; reason: 'not_configured' };

export function getSqlClient(env: Env, factory: (url: string) => SqlClient = createNeonSqlClient): DbAccess {
  const url = readDatabaseUrl(env);
  if (!url) return { ok: false, reason: 'not_configured' };
  if (!cached || cached.url !== url) cached = { url, client: factory(url) };
  return { ok: true, client: cached.client };
}

/** Test hook: forget the cached client. */
export function resetSqlClientCache(): void {
  cached = null;
}
