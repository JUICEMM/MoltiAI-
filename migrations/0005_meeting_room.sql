-- MCP 會議室：會議、發言、已讀紀錄。
-- Idempotent（CREATE TABLE IF NOT EXISTS）；不刪除、不修改既有資料表。
-- 伺服器在資料表不存在時也會執行同一段 DDL 自動建立（ensureMeetingTables）。
-- last_seq 是該場會議最後一則發言的編號，發言時在同一個敘述內加一，避免同時發言搶到相同編號。

CREATE TABLE IF NOT EXISTS meetings (
  id text PRIMARY KEY CHECK (char_length(id) BETWEEN 4 AND 40),
  workspace_id text NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  topic text NOT NULL DEFAULT '' CHECK (char_length(topic) <= 500),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  conclusion text CHECK (char_length(conclusion) <= 4000),
  last_seq integer NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  created_by text NOT NULL,
  closed_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'open' OR (conclusion IS NOT NULL AND btrim(conclusion) <> '' AND closed_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS meetings_workspace_created_idx ON meetings (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS meeting_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id text NOT NULL,
  meeting_id text NOT NULL REFERENCES meetings (id),
  seq integer NOT NULL CHECK (seq >= 1),
  sender_id text NOT NULL CHECK (char_length(sender_id) BETWEEN 1 AND 40),
  sender_name text NOT NULL,
  role_label text NOT NULL DEFAULT '',
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 4000),
  needs_decision boolean NOT NULL DEFAULT false,
  decision_resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (meeting_id, seq)
);

CREATE INDEX IF NOT EXISTS meeting_messages_pending_idx ON meeting_messages (workspace_id, meeting_id) WHERE needs_decision AND NOT decision_resolved;

CREATE TABLE IF NOT EXISTS meeting_read_receipts (
  workspace_id text NOT NULL,
  meeting_id text NOT NULL REFERENCES meetings (id),
  member_id text NOT NULL CHECK (char_length(member_id) BETWEEN 1 AND 40),
  last_read_seq integer NOT NULL DEFAULT 0 CHECK (last_read_seq >= 0),
  last_active_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, member_id)
);
