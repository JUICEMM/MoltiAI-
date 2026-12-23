// board_settings repository（看板設定，例如協調中心主持人）。只做 CREATE TABLE IF NOT EXISTS 與 upsert，不刪資料。
import type { SqlClient } from './client';

export const BOARD_SETTINGS_DDL = `CREATE TABLE IF NOT EXISTS board_settings (
  workspace_id text NOT NULL,
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 64),
  value text NOT NULL CHECK (char_length(value) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, key)
)`;

const ensured = new WeakSet<SqlClient>();

export async function ensureBoardSettingsTable(client: SqlClient): Promise<void> {
  if (ensured.has(client)) return;
  await client.query(BOARD_SETTINGS_DDL);
  ensured.add(client);
}

export async function getBoardSetting(client: SqlClient, workspaceId: string, key: string): Promise<{ value: string; updatedAt: string } | null> {
  const rows = await client.query('SELECT value, updated_at FROM board_settings WHERE workspace_id = $1 AND key = $2', [workspaceId, key]);
  if (!rows[0]) return null;
  const u = rows[0].updated_at;
  return { value: String(rows[0].value), updatedAt: u instanceof Date ? u.toISOString() : String(u) };
}

export async function setBoardSetting(client: SqlClient, workspaceId: string, key: string, value: string): Promise<{ value: string; updatedAt: string }> {
  const rows = await client.query(
    `INSERT INTO board_settings (workspace_id, key, value, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (workspace_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
     RETURNING value, updated_at`,
    [workspaceId, key, value],
  );
  const u = rows[0]?.updated_at;
  return { value, updatedAt: u instanceof Date ? u.toISOString() : u ? String(u) : new Date().toISOString() };
}
