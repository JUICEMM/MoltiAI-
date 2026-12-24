// MCP 會議室 repository。每個查詢都以 workspace_id 限定、全部使用參數，不拼接使用者輸入。
// ensureMeetingTables 只做 CREATE TABLE/INDEX IF NOT EXISTS，不刪除或修改既有資料表。

import type { Row, SqlClient } from './client';
import type { Meeting, MeetingMessage, MeetingReceipt } from '../../src/meeting/model';

export const MEETINGS_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS meetings (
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
)`,
  `CREATE INDEX IF NOT EXISTS meetings_workspace_created_idx ON meetings (workspace_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS meeting_messages (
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
)`,
  `CREATE INDEX IF NOT EXISTS meeting_messages_pending_idx ON meeting_messages (workspace_id, meeting_id) WHERE needs_decision AND NOT decision_resolved`,
  `CREATE TABLE IF NOT EXISTS meeting_read_receipts (
  workspace_id text NOT NULL,
  meeting_id text NOT NULL REFERENCES meetings (id),
  member_id text NOT NULL CHECK (char_length(member_id) BETWEEN 1 AND 40),
  last_read_seq integer NOT NULL DEFAULT 0 CHECK (last_read_seq >= 0),
  last_active_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, member_id)
)`,
  `CREATE TABLE IF NOT EXISTS meeting_ai_replies (
  workspace_id text NOT NULL,
  meeting_id text NOT NULL REFERENCES meetings (id),
  trigger_message_id bigint NOT NULL,
  ai_id text NOT NULL CHECK (char_length(ai_id) BETWEEN 1 AND 40),
  status text NOT NULL CHECK (status IN ('claimed', 'dispatched', 'replied')),
  reply_message_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, trigger_message_id, ai_id)
)`,
  `CREATE INDEX IF NOT EXISTS meeting_ai_replies_workspace_idx ON meeting_ai_replies (workspace_id, meeting_id)`,
];

const ensured = new WeakSet<SqlClient>();

export async function ensureMeetingTables(client: SqlClient): Promise<void> {
  if (ensured.has(client)) return;
  for (const statement of MEETINGS_DDL) {
    try {
      await client.query(statement);
    } catch {
      // 兩個請求第一次同時建表時，Postgres 可能對 IF NOT EXISTS 回重複鍵錯誤；重試一次就會看到表已存在。
      await client.query(statement);
    }
  }
  ensured.add(client);
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));

const MEETING_COLUMNS = `m.id, m.title, m.topic, m.status, m.conclusion, m.last_seq, m.created_by, m.closed_by, m.created_at, m.closed_at, m.updated_at,
  (SELECT count(*)::int FROM meeting_messages p WHERE p.meeting_id = m.id AND p.needs_decision AND NOT p.decision_resolved) AS pending_decisions`;

const toMeeting = (r: Row): Meeting => ({
  id: String(r.id),
  title: String(r.title),
  topic: r.topic == null ? '' : String(r.topic),
  status: r.status === 'closed' ? 'closed' : 'open',
  conclusion: r.conclusion == null ? null : String(r.conclusion),
  messageCount: Number(r.last_seq),
  pendingDecisions: Number(r.pending_decisions),
  createdBy: String(r.created_by),
  closedBy: r.closed_by == null ? null : String(r.closed_by),
  createdAt: iso(r.created_at),
  closedAt: isoOrNull(r.closed_at),
  updatedAt: iso(r.updated_at),
});

const MESSAGE_COLUMNS = 'id, meeting_id, seq, sender_id, sender_name, role_label, content, needs_decision, decision_resolved, created_at';

const toMessage = (r: Row): MeetingMessage => ({
  id: String(r.id),
  meetingId: String(r.meeting_id),
  seq: Number(r.seq),
  senderId: String(r.sender_id),
  senderName: String(r.sender_name),
  roleLabel: String(r.role_label ?? ''),
  content: String(r.content),
  needsDecision: r.needs_decision === true,
  decisionResolved: r.decision_resolved === true,
  createdAt: iso(r.created_at),
});

const toReceipt = (r: Row): MeetingReceipt => ({
  memberId: String(r.member_id),
  lastReadSeq: Number(r.last_read_seq),
  lastActiveAt: iso(r.last_active_at),
});

export async function listMeetings(client: SqlClient, workspaceId: string, limit = 200): Promise<Meeting[]> {
  const rows = await client.query(
    `SELECT ${MEETING_COLUMNS} FROM meetings m WHERE m.workspace_id = $1 ORDER BY (m.status = 'open') DESC, m.created_at DESC, m.id DESC LIMIT $2`,
    [workspaceId, limit],
  );
  return rows.map(toMeeting);
}

export async function getMeeting(client: SqlClient, workspaceId: string, id: string): Promise<Meeting | null> {
  const rows = await client.query(`SELECT ${MEETING_COLUMNS} FROM meetings m WHERE m.workspace_id = $1 AND m.id = $2`, [workspaceId, id]);
  return rows[0] ? toMeeting(rows[0]) : null;
}

export async function insertMeeting(client: SqlClient, workspaceId: string, id: string, input: { title: string; topic: string }, createdBy: string): Promise<Meeting> {
  const rows = await client.query(
    'INSERT INTO meetings (id, workspace_id, title, topic, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *, 0 AS pending_decisions',
    [id, workspaceId, input.title, input.topic, createdBy],
  );
  return toMeeting(rows[0]);
}

/** 只關閉進行中的會議；找不到或已關閉時回 null，由呼叫端判斷原因。 */
export async function closeMeeting(client: SqlClient, workspaceId: string, id: string, conclusion: string, closedBy: string | null): Promise<Meeting | null> {
  const rows = await client.query(
    `UPDATE meetings m SET status = 'closed', conclusion = $3, closed_by = $4, closed_at = now(), updated_at = now()
     WHERE m.workspace_id = $1 AND m.id = $2 AND m.status = 'open' RETURNING ${MEETING_COLUMNS}`,
    [workspaceId, id, conclusion, closedBy],
  );
  return rows[0] ? toMeeting(rows[0]) : null;
}

/** 取最新的 limit 則，再依編號由舊到新排列。 */
export async function listMessages(client: SqlClient, workspaceId: string, meetingId: string, limit: number, afterSeq = 0): Promise<MeetingMessage[]> {
  const rows = await client.query(
    `SELECT ${MESSAGE_COLUMNS} FROM meeting_messages WHERE workspace_id = $1 AND meeting_id = $2 AND seq > $3 ORDER BY seq DESC LIMIT $4`,
    [workspaceId, meetingId, afterSeq, limit],
  );
  return rows.map(toMessage).reverse();
}

export async function getMessage(client: SqlClient, workspaceId: string, meetingId: string, messageId: string): Promise<MeetingMessage | null> {
  const rows = await client.query(
    `SELECT ${MESSAGE_COLUMNS} FROM meeting_messages WHERE workspace_id = $1 AND meeting_id = $2 AND id = $3::bigint`,
    [workspaceId, meetingId, messageId],
  );
  return rows[0] ? toMessage(rows[0]) : null;
}

export async function listPendingDecisions(client: SqlClient, workspaceId: string, meetingId: string): Promise<MeetingMessage[]> {
  const rows = await client.query(
    `SELECT ${MESSAGE_COLUMNS} FROM meeting_messages WHERE workspace_id = $1 AND meeting_id = $2 AND needs_decision AND NOT decision_resolved ORDER BY seq`,
    [workspaceId, meetingId],
  );
  return rows.map(toMessage);
}

/** 全部會議（含已關閉）仍待老闆拍板的件數，關閉會議不會讓待拍板事項消失。 */
export async function countPendingDecisions(client: SqlClient, workspaceId: string): Promise<number> {
  const rows = await client.query(
    'SELECT count(*)::int AS total FROM meeting_messages WHERE workspace_id = $1 AND needs_decision AND NOT decision_resolved',
    [workspaceId],
  );
  return Number(rows[0].total);
}

export interface NewMessage { senderId: string; senderName: string; roleLabel: string; content: string; needsDecision: boolean }

/**
 * 發言：同一個敘述內完成「編號加一、寫入發言、更新發言者已讀」。
 * UPDATE 會鎖住該場會議，所以同時發言不會撞號。預設關閉後寫不進去（回 null）；allowClosed 只給老闆回覆待拍板用。
 */
export async function insertMessage(client: SqlClient, workspaceId: string, meetingId: string, m: NewMessage, options: { allowClosed?: boolean } = {}): Promise<MeetingMessage | null> {
  // 一般發言只能寫進進行中的會議。老闆回覆待拍板事項時，關閉後仍要留下回覆，所以允許寫入已關閉會議。
  const openOnly = options.allowClosed ? '' : " AND status = 'open'";
  const rows = await client.query(
    `WITH target AS (
       UPDATE meetings SET last_seq = last_seq + 1, updated_at = now()
       WHERE workspace_id = $1 AND id = $2${openOnly} RETURNING id, workspace_id, last_seq
     ), receipt AS (
       INSERT INTO meeting_read_receipts (workspace_id, meeting_id, member_id, last_read_seq, last_active_at)
       SELECT workspace_id, id, $3::text, last_seq, now() FROM target
       ON CONFLICT (meeting_id, member_id) DO UPDATE SET last_read_seq = GREATEST(meeting_read_receipts.last_read_seq, EXCLUDED.last_read_seq), last_active_at = now()
     )
     INSERT INTO meeting_messages (workspace_id, meeting_id, seq, sender_id, sender_name, role_label, content, needs_decision)
     SELECT workspace_id, id, last_seq, $3::text, $4::text, $5::text, $6::text, $7::boolean FROM target
     RETURNING ${MESSAGE_COLUMNS}`,
    [workspaceId, meetingId, m.senderId, m.senderName, m.roleLabel, m.content, m.needsDecision],
  );
  return rows[0] ? toMessage(rows[0]) : null;
}

/** 只能處理有標記「待拍板」的發言；其他發言回 null。 */
export async function setDecisionResolved(client: SqlClient, workspaceId: string, meetingId: string, messageId: string, resolved: boolean): Promise<MeetingMessage | null> {
  const rows = await client.query(
    `UPDATE meeting_messages SET decision_resolved = $4::boolean
     WHERE workspace_id = $1 AND meeting_id = $2 AND id = $3::bigint AND needs_decision RETURNING ${MESSAGE_COLUMNS}`,
    [workspaceId, meetingId, messageId, resolved],
  );
  return rows[0] ? toMessage(rows[0]) : null;
}

export async function listReceipts(client: SqlClient, workspaceId: string, meetingId: string): Promise<MeetingReceipt[]> {
  const rows = await client.query(
    'SELECT member_id, last_read_seq, last_active_at FROM meeting_read_receipts WHERE workspace_id = $1 AND meeting_id = $2',
    [workspaceId, meetingId],
  );
  return rows.map(toReceipt);
}

/** 標已讀：seq 為 null 代表讀到最新；不會超過最新編號，也不會倒退。會議不存在時回 null。 */
export type AiReplyClaimStatus = 'claimed' | 'dispatched' | 'replied';
export interface AiReplyClaim { status: AiReplyClaimStatus; replyMessageId: string | null }

const toClaim = (r: Row): AiReplyClaim => ({
  status: r.status === 'replied' || r.status === 'dispatched' ? r.status : 'claimed',
  replyMessageId: r.reply_message_id == null ? null : String(r.reply_message_id),
});

export async function getAiReplyClaim(client: SqlClient, workspaceId: string, meetingId: string, triggerMessageId: string, aiId: string): Promise<AiReplyClaim | null> {
  const rows = await client.query(
    'SELECT status, reply_message_id FROM meeting_ai_replies WHERE workspace_id = $1 AND meeting_id = $2 AND trigger_message_id = $3::bigint AND ai_id = $4',
    [workspaceId, meetingId, triggerMessageId, aiId],
  );
  return rows[0] ? toClaim(rows[0]) : null;
}

export const AI_REPLY_CLAIM_STALE_MS = 2 * 60_000;

/** 搶下這次觸發；已有紀錄時回既有狀態，呼叫端不可再寫入或再打 Webhook。超過 2 分鐘仍停在 claimed 的佔位可以重搶。 */
export async function claimAiReply(client: SqlClient, workspaceId: string, meetingId: string, triggerMessageId: string, aiId: string, now = new Date()): Promise<{ claimed: true } | { claimed: false; existing: AiReplyClaim }> {
  const inserted = await client.query(
    `INSERT INTO meeting_ai_replies (workspace_id, meeting_id, trigger_message_id, ai_id, status)
     VALUES ($1, $2, $3::bigint, $4, 'claimed')
     ON CONFLICT (meeting_id, trigger_message_id, ai_id) DO NOTHING
     RETURNING status, reply_message_id`,
    [workspaceId, meetingId, triggerMessageId, aiId],
  );
  if (inserted[0]) return { claimed: true };
  const staleBefore = new Date(now.getTime() - AI_REPLY_CLAIM_STALE_MS).toISOString();
  const reclaimed = await client.query(
    `UPDATE meeting_ai_replies SET updated_at = $5::timestamptz
     WHERE workspace_id = $1 AND meeting_id = $2 AND trigger_message_id = $3::bigint AND ai_id = $4
       AND status = 'claimed' AND updated_at <= $6::timestamptz
     RETURNING status, reply_message_id`,
    [workspaceId, meetingId, triggerMessageId, aiId, now.toISOString(), staleBefore],
  );
  if (reclaimed[0]) return { claimed: true };
  const existing = await getAiReplyClaim(client, workspaceId, meetingId, triggerMessageId, aiId);
  return { claimed: false, existing: existing ?? { status: 'claimed', replyMessageId: null } };
}

export async function finishAiReply(client: SqlClient, workspaceId: string, meetingId: string, triggerMessageId: string, aiId: string, status: 'dispatched' | 'replied', replyMessageId: string | null): Promise<void> {
  await client.query(
    `UPDATE meeting_ai_replies SET status = $5, reply_message_id = $6::bigint, updated_at = now()
     WHERE workspace_id = $1 AND meeting_id = $2 AND trigger_message_id = $3::bigint AND ai_id = $4`,
    [workspaceId, meetingId, triggerMessageId, aiId, status, replyMessageId],
  );
}

/** 呼叫失敗時放掉佔位，讓之後可以重試；已 dispatched／replied 的不刪。 */
export async function releaseAiReplyClaim(client: SqlClient, workspaceId: string, meetingId: string, triggerMessageId: string, aiId: string): Promise<void> {
  await client.query(
    `DELETE FROM meeting_ai_replies
     WHERE workspace_id = $1 AND meeting_id = $2 AND trigger_message_id = $3::bigint AND ai_id = $4 AND status = 'claimed'`,
    [workspaceId, meetingId, triggerMessageId, aiId],
  );
}

export async function markRead(client: SqlClient, workspaceId: string, meetingId: string, memberId: string, seq: number | null): Promise<MeetingReceipt | null> {
  const rows = await client.query(
    `INSERT INTO meeting_read_receipts (workspace_id, meeting_id, member_id, last_read_seq, last_active_at)
     SELECT m.workspace_id, m.id, $3::text, LEAST(COALESCE($4::int, m.last_seq), m.last_seq), now()
     FROM meetings m WHERE m.workspace_id = $1 AND m.id = $2
     ON CONFLICT (meeting_id, member_id) DO UPDATE SET last_read_seq = GREATEST(meeting_read_receipts.last_read_seq, EXCLUDED.last_read_seq), last_active_at = now()
     RETURNING member_id, last_read_seq, last_active_at`,
    [workspaceId, meetingId, memberId, seq],
  );
  return rows[0] ? toReceipt(rows[0]) : null;
}
