// 記憶體版會議室資料庫：只認得 repository 實際送出的 SQL，其他一律丟錯，避免新 SQL 沒被測到。
import type { Row, SqlClient } from '../../services/db/client';

const NOW = '2026-12-23T10:05:00.000Z';

export class MemoryMeetingDb implements SqlClient {
  meetings: Row[] = [];
  messages: Row[] = [];
  receipts: Row[] = [];
  aiReplies: Row[] = [];
  tasks: Row[] = [];
  coordinator: string | null = null;
  statements: { sql: string; params: readonly unknown[] }[] = [];
  /** SQL 含這段文字就丟錯，用來模擬部分或全部讀不到。 */
  failOn: string | null = null;

  private pending = (r: Row) => this.messages.filter((m) => m.meeting_id === r.id && m.needs_decision && !m.decision_resolved).length;
  private view = (r: Row): Row => ({ ...r, pending_decisions: this.pending(r) });
  private receipt(meetingId: unknown, memberId: unknown, seq: number): Row {
    let row = this.receipts.find((r) => r.meeting_id === meetingId && r.member_id === memberId);
    if (!row) { row = { meeting_id: meetingId, member_id: memberId, last_read_seq: 0 }; this.receipts.push(row); }
    row.last_read_seq = Math.max(Number(row.last_read_seq), seq);
    row.last_active_at = NOW;
    return row;
  }

  async query(text: string, params: readonly unknown[] = []): Promise<Row[]> {
    const sql = text.replace(/\s+/g, ' ').trim();
    this.statements.push({ sql, params });
    if (this.failOn !== null && sql.includes(this.failOn)) throw new Error('postgres://u:secret@h/db');
    if (/^CREATE (TABLE|INDEX) IF NOT EXISTS /.test(sql)) return [];
    const [ws, id] = params;
    const own = (r: Row) => r.workspace_id === ws;

    if (sql.startsWith('INSERT INTO meetings ')) {
      const [mid, workspace, title, topic, createdBy] = params;
      if (this.meetings.some((m) => m.id === mid)) throw new Error('duplicate key value violates unique constraint');
      const row = { id: mid, workspace_id: workspace, title, topic, status: 'open', conclusion: null, last_seq: 0, created_by: createdBy, closed_by: null, created_at: NOW, closed_at: null, updated_at: NOW };
      this.meetings.unshift(row);
      return [this.view(row)];
    }
    if (sql.startsWith('SELECT m.id') && sql.includes('ORDER BY')) return this.meetings.filter(own).sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open')).map(this.view);
    if (sql.startsWith('SELECT m.id')) return this.meetings.filter((m) => own(m) && m.id === id).map(this.view);
    if (sql.startsWith('UPDATE meetings m SET status')) {
      const row = this.meetings.find((m) => own(m) && m.id === id && m.status === 'open');
      if (!row) return [];
      Object.assign(row, { status: 'closed', conclusion: params[2], closed_by: params[3], closed_at: NOW });
      return [this.view(row)];
    }
    if (sql.startsWith('WITH target AS')) {
      const openOnly = sql.includes("status = 'open'");
      const row = this.meetings.find((m) => own(m) && m.id === id && (!openOnly || m.status === 'open'));
      if (!row) return [];
      row.last_seq = Number(row.last_seq) + 1;
      const [, , sender, name, role, content, needs] = params;
      const msg = { id: String(this.messages.length + 1), workspace_id: ws, meeting_id: id, seq: row.last_seq, sender_id: sender, sender_name: name, role_label: role, content, needs_decision: needs, decision_resolved: false, created_at: NOW };
      this.messages.push(msg);
      this.receipt(id, sender, Number(row.last_seq));
      return [{ ...msg }];
    }
    if (sql.startsWith('SELECT id, meeting_id, seq') && sql.includes('id = $3')) {
      return this.messages.filter((m) => own(m) && m.meeting_id === id && String(m.id) === String(params[2]));
    }
    if (sql.includes('FROM meeting_messages WHERE') && sql.startsWith('SELECT count')) return [{ total: this.messages.filter((m) => own(m) && m.needs_decision && !m.decision_resolved).length }];
    if (sql.includes('FROM meeting_messages WHERE') && sql.includes('ORDER BY seq DESC')) {
      return this.messages.filter((m) => own(m) && m.meeting_id === id && Number(m.seq) > Number(params[2])).reverse().slice(0, Number(params[3]));
    }
    if (sql.includes('FROM meeting_messages WHERE') && sql.endsWith('ORDER BY seq')) return this.messages.filter((m) => own(m) && m.meeting_id === id && m.needs_decision && !m.decision_resolved);
    if (sql.startsWith('UPDATE meeting_messages')) {
      const msg = this.messages.find((m) => own(m) && m.meeting_id === id && m.id === params[2] && m.needs_decision);
      if (!msg) return [];
      msg.decision_resolved = params[3];
      return [{ ...msg }];
    }
    if (sql.startsWith('SELECT member_id')) return this.receipts.filter((r) => r.meeting_id === id);
    if (sql.startsWith('INSERT INTO meeting_ai_replies')) {
      const [workspace, meetingId, triggerId, aiId] = params;
      if (this.aiReplies.some((r) => r.meeting_id === meetingId && String(r.trigger_message_id) === String(triggerId) && r.ai_id === aiId)) return [];
      const row = { workspace_id: workspace, meeting_id: meetingId, trigger_message_id: triggerId, ai_id: aiId, status: 'claimed', reply_message_id: null, updated_at: NOW };
      this.aiReplies.push(row);
      return [{ status: row.status, reply_message_id: row.reply_message_id }];
    }
    if (sql.startsWith('SELECT status, reply_message_id FROM meeting_ai_replies')) {
      return this.aiReplies.filter((r) => r.workspace_id === ws && r.meeting_id === id && String(r.trigger_message_id) === String(params[2]) && r.ai_id === params[3])
        .map((r) => ({ status: r.status, reply_message_id: r.reply_message_id }));
    }
    if (sql.startsWith('UPDATE meeting_ai_replies SET updated_at')) {
      const row = this.aiReplies.find((r) => r.workspace_id === ws && r.meeting_id === id && String(r.trigger_message_id) === String(params[2]) && r.ai_id === params[3] && r.status === 'claimed' && String(r.updated_at) <= String(params[5]));
      if (!row) return [];
      row.updated_at = params[4];
      return [{ status: row.status, reply_message_id: row.reply_message_id }];
    }
    if (sql.startsWith('UPDATE meeting_ai_replies')) {
      const row = this.aiReplies.find((r) => r.workspace_id === ws && r.meeting_id === id && String(r.trigger_message_id) === String(params[2]) && r.ai_id === params[3]);
      if (row) { row.status = params[4]; row.reply_message_id = params[5]; row.updated_at = NOW; }
      return [];
    }
    if (sql.startsWith('DELETE FROM meeting_ai_replies')) {
      this.aiReplies = this.aiReplies.filter((r) => !(r.workspace_id === ws && r.meeting_id === id && String(r.trigger_message_id) === String(params[2]) && r.ai_id === params[3] && r.status === 'claimed'));
      return [];
    }
    if (sql.startsWith('INSERT INTO meeting_read_receipts')) {
      const row = this.meetings.find((m) => own(m) && m.id === id);
      if (!row) return [];
      return [{ ...this.receipt(id, params[2], Math.min(Number(params[3] ?? row.last_seq), Number(row.last_seq))) }];
    }
    if (sql.includes('FROM board_tasks') && sql.includes("status <> 'done'")) {
      const open = this.tasks.filter((t) => own(t) && t.status !== 'done');
      return sql.startsWith('SELECT count') ? [{ total: open.length }] : open;
    }
    if (sql.startsWith('SELECT value, updated_at FROM board_settings')) return this.coordinator ? [{ value: this.coordinator, updated_at: NOW }] : [];
    throw new Error('MemoryMeetingDb: unexpected SQL: ' + sql.slice(0, 80));
  }
}

export const taskRow = (id: string, status: string, assignee = 'claude'): Row => ({
  id, workspace_id: 'moltiai', title: '任務 ' + id, assignee, priority: 'medium', due_date: null, requires_approval: true, description: '', status, created_at: NOW, updated_at: NOW,
});
