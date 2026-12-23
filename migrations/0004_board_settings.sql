-- 整合看板設定（目前用於「協調中心主持人」）。
-- Idempotent（CREATE TABLE IF NOT EXISTS）；不刪除、不修改既有資料表。伺服器也會在資料表不存在時執行同一段 DDL。

CREATE TABLE IF NOT EXISTS board_settings (
  workspace_id text NOT NULL,
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 64),
  value text NOT NULL CHECK (char_length(value) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, key)
);
