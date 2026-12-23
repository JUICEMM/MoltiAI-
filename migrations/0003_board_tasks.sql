-- 整合看板「直接交派工作」：Michael 在 /board 建立的派工單。
-- Idempotent（CREATE TABLE IF NOT EXISTS）；不刪除、不修改既有資料表。
-- 伺服器在資料表不存在時也會執行同一段 DDL 自動建立（ensureBoardTasksTable）。
-- 只存工作內容與指派的 AI，不存客戶個資；刪除採軟刪除（deleted_at），不實體刪除。

CREATE TABLE IF NOT EXISTS board_tasks (
  id text PRIMARY KEY CHECK (char_length(id) BETWEEN 4 AND 40),
  workspace_id text NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  assignee text NOT NULL CHECK (assignee IN ('grok', 'chatgpt', 'claude', 'gemini', 'muse', 'copilot', 'deepseek')),
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
  due_date date,
  requires_approval boolean NOT NULL DEFAULT true,
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'review', 'done')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS board_tasks_workspace_updated_idx ON board_tasks (workspace_id, updated_at DESC);
