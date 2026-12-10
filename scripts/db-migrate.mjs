// Applies migrations/*.sql in filename order to the database in DATABASE_URL (read from the process
// environment only — this script never reads .env files and never prints the URL).
//
//   npm run db:migrate -- --dry-run   # list pending files and statements; no connection is made
//   npm run db:migrate                # apply pending migrations, each in one transaction
//
// Applied migration ids are stored in schema_migrations. Re-running is safe.

import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

/** Splits a migration file into statements. Migrations must not use dollar-quoted bodies. */
export function splitSqlStatements(sqlText) {
  if (sqlText.includes('$$')) throw new Error('Dollar-quoted SQL is not supported by this runner.');
  const withoutComments = sqlText
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n');
  return withoutComments
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
}

export async function listMigrationFiles(dir = MIGRATIONS_DIR) {
  const entries = await readdir(dir);
  return entries.filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
}

function databaseUrl() {
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'postgres:' || url.protocol === 'postgresql:' ? raw : null;
  } catch {
    return null;
  }
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const files = await listMigrationFiles();
  const migrations = await Promise.all(files.map(async (file) => ({
    id: file.replace(/\.sql$/, ''),
    statements: splitSqlStatements(await readFile(path.join(MIGRATIONS_DIR, file), 'utf8')),
  })));

  if (dryRun) {
    for (const m of migrations) console.log(`${m.id}: ${m.statements.length} statements`);
    console.log('Dry run: no database connection was made.');
    return;
  }

  const url = databaseUrl();
  if (!url) {
    console.error('DATABASE_URL is not set (or is not a postgres:// URL). Nothing was applied.');
    process.exitCode = 1;
    return;
  }

  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(url);
  await sql.query('CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const applied = new Set((await sql.query('SELECT id FROM schema_migrations')).map((row) => row.id));

  for (const m of migrations) {
    if (applied.has(m.id)) {
      console.log(`skip    ${m.id} (already applied)`);
      continue;
    }
    await sql.transaction([
      ...m.statements.map((statement) => sql.query(statement)),
      sql.query('INSERT INTO schema_migrations (id) VALUES ($1)', [m.id]),
    ]);
    console.log(`applied ${m.id} (${m.statements.length} statements)`);
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`Migration failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
