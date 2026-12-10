-- V2-M0 segment 5: dispatch audit and budget-guard usage counters.
-- Applied by `npm run db:migrate` (scripts/db-migrate.mjs). Idempotent; no seed data.
-- Rules: every row carries workspace_id (derived server-side, never from the client);
-- no personal data or prompt content is stored.

CREATE TABLE IF NOT EXISTS schema_migrations (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS task_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  route text NOT NULL,
  services text[] NOT NULL DEFAULT '{}',
  target text,
  task_key text,
  status text NOT NULL,
  http_status integer,
  actor_kind text NOT NULL CHECK (actor_kind IN ('user', 'machine', 'anonymous')),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT task_audit_task_key_len CHECK (task_key IS NULL OR char_length(task_key) <= 200),
  CONSTRAINT task_audit_status_len CHECK (char_length(status) <= 64)
);

CREATE INDEX IF NOT EXISTS task_audit_workspace_time_idx ON task_audit (workspace_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS task_audit_workspace_target_time_idx ON task_audit (workspace_id, target, occurred_at DESC);

-- One row per workspace, service and Asia/Taipei calendar day. Monthly usage = SUM over the month.
CREATE TABLE IF NOT EXISTS usage_counters (
  workspace_id text NOT NULL,
  service text NOT NULL,
  usage_date date NOT NULL,
  count integer NOT NULL DEFAULT 0 CHECK (count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, service, usage_date)
);
