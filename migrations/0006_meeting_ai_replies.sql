-- 會議室即時回覆的冪等紀錄：同一則觸發發言 + 同一位 AI 只回一次、Webhook 只打一次。
-- Idempotent（CREATE TABLE/INDEX IF NOT EXISTS）；不刪除、不修改既有資料表。

CREATE TABLE IF NOT EXISTS meeting_ai_replies (
  workspace_id text NOT NULL,
  meeting_id text NOT NULL REFERENCES meetings (id),
  trigger_message_id bigint NOT NULL,
  ai_id text NOT NULL CHECK (char_length(ai_id) BETWEEN 1 AND 40),
  status text NOT NULL CHECK (status IN ('claimed', 'dispatched', 'replied')),
  reply_message_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, trigger_message_id, ai_id)
);

CREATE INDEX IF NOT EXISTS meeting_ai_replies_workspace_idx ON meeting_ai_replies (workspace_id, meeting_id);
