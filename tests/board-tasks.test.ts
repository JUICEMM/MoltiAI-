import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { H3 } from 'nitro/h3';
import authMiddleware from '../server/middleware/00.auth';
// @ts-expect-error 邊緣中介層是純 JS，沒有型別宣告
import edgeMiddleware from '../middleware.js';
import { SESSION_COOKIE } from '../server/lib/auth/config';
import { createSessionToken } from '../server/lib/auth/session';
import { handleCreateTask, handleDeleteTask, handleListTasks, handleUpdateTask } from '../server/lib/board/tasks-handler';
import { assigneeLabel, dispatchBlock, validateNewTask, validateTaskPatch, TASK_ASSIGNEES } from '../src/board/tasks';
import { BOARD_TASKS_DDL } from '../services/db/board-tasks';
import type { Row, SqlClient } from '../services/db/client';
import type { BoardTask } from '../src/board/tasks';

// 記憶體版 board_tasks：只認得 repository 實際送出的 SQL，其他一律丟錯。
class MemoryTasksDb implements SqlClient {
  rows: (Row & { workspace_id: string; deleted_at: string | null })[] = [];
  statements: string[] = [];
  failWith: Error | null = null;

  async query(text: string, params: readonly unknown[] = []): Promise<Row[]> {
    const sql = text.replace(/\s+/g, ' ').trim();
    this.statements.push(sql);
    if (this.failWith) throw this.failWith;
    if (sql.startsWith('CREATE TABLE IF NOT EXISTS board_tasks') || sql.startsWith('CREATE INDEX IF NOT EXISTS board_tasks')) return [];
    if (sql.startsWith('SELECT id, title') && sql.includes('FROM board_tasks')) {
      return this.rows.filter((r) => r.workspace_id === params[0] && r.deleted_at === null).slice().reverse();
    }
    if (sql.startsWith('INSERT INTO board_tasks')) {
      const [id, ws, title, assignee, priority, due, approval, description] = params;
      if (this.rows.some((r) => r.id === id)) throw new Error('duplicate key value violates unique constraint');
      const now = new Date().toISOString();
      const r = { id, workspace_id: String(ws), title, assignee, priority, due_date: due ?? null, requires_approval: approval, description, status: 'todo', created_at: now, updated_at: now, deleted_at: null } as Row & { workspace_id: string; deleted_at: string | null };
      this.rows.push(r);
      return [r];
    }
    if (sql.startsWith('UPDATE board_tasks SET status = COALESCE')) {
      const [ws, id, status, priority, assignee, dueSet, due, approval] = params;
      const r = this.rows.find((x) => x.workspace_id === ws && x.id === id && x.deleted_at === null);
      if (!r) return [];
      if (status !== null) r.status = status;
      if (priority !== null) r.priority = priority;
      if (assignee !== null) r.assignee = assignee;
      if (dueSet === true) r.due_date = due ?? null;
      if (approval !== null) r.requires_approval = approval;
      r.updated_at = new Date().toISOString();
      return [r];
    }
    if (sql.startsWith('UPDATE board_tasks SET deleted_at = now()')) {
      const r = this.rows.find((x) => x.workspace_id === params[0] && x.id === params[1] && x.deleted_at === null);
      if (!r) return [];
      r.deleted_at = new Date().toISOString();
      return [{ id: r.id }];
    }
    throw new Error('MemoryTasksDb: unexpected SQL: ' + sql.slice(0, 80));
  }
}

const user = { kind: "user", email: "owner@example.com", issuedAt: 0, expiresAt: 4102444800 } as const;
const NOW = new Date('2026-12-23T03:00:00Z');
const post = (body: unknown) => new Request('http://127.0.0.1/api/v2/board/tasks', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const patch = (id: string, body: unknown) => new Request('http://127.0.0.1/api/v2/board/tasks/' + id, { method: 'PATCH', body: JSON.stringify(body) });
const data = async <T>(res: Response) => ((await res.json()) as { data: T }).data;

describe('直接交派工作：輸入驗證', () => {
  it('七位可指派 AI；Muse 與探吉是同一個 AI，只列一筆「探吉（Muse AI）」', () => {
    expect(TASK_ASSIGNEES.map((a) => a.label)).toEqual(['金總經理 Grok Bot', 'ChatGPT Plus', 'Claude Pro／Duet', 'Gemini Pro', '探吉（Muse AI）', 'M365 Copilot', 'DeepSeek']);
    expect(TASK_ASSIGNEES.filter((a) => /muse|探吉/i.test(a.label)).map((a) => a.id)).toEqual(['muse']);
  });

  it('舊代號 tanji 指派時視為 muse，不會另外建立一位 AI', () => {
    expect(validateNewTask({ title: '社群貼文', assignee: 'tanji' })).toMatchObject({ ok: true, value: { assignee: 'muse' } });
    expect(validateTaskPatch({ assignee: 'tanji' })).toEqual({ ok: true, value: { assignee: 'muse' } });
    expect(assigneeLabel('tanji')).toBe('探吉（Muse AI）');
    expect(assigneeLabel('muse')).toBe('探吉（Muse AI）');
  });
  it('任務名稱必填', () => {
    expect(validateNewTask({ assignee: 'grok' }).ok).toBe(false);
    expect(validateNewTask({ title: '   ', assignee: 'grok' }).ok).toBe(false);
  });
  it('指派對象、優先順序、日期、核准旗標都要合法', () => {
    expect(validateNewTask({ title: 'a', assignee: 'manus' }).ok).toBe(false);
    expect(validateNewTask({ title: 'a', assignee: 'grok', priority: 'urgent' }).ok).toBe(false);
    expect(validateNewTask({ title: 'a', assignee: 'grok', dueDate: '2026-02-30' }).ok).toBe(false);
    expect(validateNewTask({ title: 'a', assignee: 'grok', dueDate: '12/30' }).ok).toBe(false);
    expect(validateNewTask({ title: 'a', assignee: 'grok', requiresApproval: 'yes' }).ok).toBe(false);
    expect(validateNewTask({ title: 'x'.repeat(121), assignee: 'grok' }).ok).toBe(false);
  });
  it('預設：優先順序中、需 Michael 核准', () => {
    const v = validateNewTask({ title: ' 整理名單 ', assignee: 'claude' });
    expect(v).toEqual({ ok: true, value: { title: '整理名單', assignee: 'claude', priority: 'medium', dueDate: null, requiresApproval: true, description: '' } });
  });
  it('更新只接受合法狀態，且至少一個欄位', () => {
    expect(validateTaskPatch({ status: 'archived' }).ok).toBe(false);
    expect(validateTaskPatch({}).ok).toBe(false);
    expect(validateTaskPatch({ status: 'review' })).toEqual({ ok: true, value: { status: 'review' } });
  });
});

describe('直接交派工作：API', () => {
  let mem: MemoryTasksDb;
  const deps = () => ({ db: { ok: true as const, client: mem }, now: NOW, random: () => 'AB12' });
  beforeEach(() => { mem = new MemoryTasksDb(); });

  it('自動建立資料表只用不刪資料的 DDL', () => {
    for (const s of BOARD_TASKS_DDL) expect(s).toMatch(/^CREATE (TABLE|INDEX) IF NOT EXISTS board_tasks/);
    expect(BOARD_TASKS_DDL.join(' ')).not.toMatch(/\b(DROP|TRUNCATE|DELETE FROM|ALTER)\b/i);
  });

  it('建立 → 列出 → 改狀態 → 軟刪除', async () => {
    const created = await handleCreateTask(post({ title: '整理本週名單', assignee: 'gemini', priority: 'high', dueDate: '2026-12-28', description: '交付：名單' }), user, {}, deps());
    expect(created.status).toBe(201);
    const task = (await data<{ task: BoardTask }>(created)).task;
    expect(task).toMatchObject({ id: 'T-20261223-AB12', status: 'todo', requiresApproval: true, dueDate: '2026-12-28', assignee: 'gemini' });
    expect(mem.statements.some((s) => s.startsWith('CREATE TABLE IF NOT EXISTS board_tasks'))).toBe(true);

    const listed = await handleListTasks('GET', user, {}, deps());
    expect((await data<{ tasks: BoardTask[] }>(listed)).tasks.map((t) => t.id)).toEqual([task.id]);

    const updated = await handleUpdateTask(patch(task.id, { status: 'review' }), task.id, user, {}, deps());
    expect((await data<{ task: BoardTask }>(updated)).task.status).toBe('review');

    const cleared = await handleUpdateTask(patch(task.id, { dueDate: null }), task.id, user, {}, deps());
    expect((await data<{ task: BoardTask }>(cleared)).task).toMatchObject({ dueDate: null, status: 'review' });

    const deleted = await handleDeleteTask('DELETE', task.id, user, {}, deps());
    expect(deleted.status).toBe(200);
    expect(mem.rows).toHaveLength(1); // 軟刪除：資料仍在
    expect((await data<{ tasks: BoardTask[] }>(await handleListTasks('GET', user, {}, deps()))).tasks).toHaveLength(0);
    expect((await handleUpdateTask(patch(task.id, { status: 'done' }), task.id, user, {}, deps())).status).toBe(404);
  });

  it('不合法輸入回 400，不寫入', async () => {
    expect((await handleCreateTask(post({ assignee: 'grok' }), user, {}, deps())).status).toBe(400);
    expect((await handleCreateTask(new Request('http://x/api/v2/board/tasks', { method: 'POST', body: 'not json' }), user, {}, deps())).status).toBe(400);
    expect(mem.rows).toHaveLength(0);
  });

  it('編號格式不對或不存在回 404', async () => {
    expect((await handleUpdateTask(patch('x', { status: 'done' }), '../etc', user, {}, deps())).status).toBe(404);
    expect((await handleDeleteTask('DELETE', 'T-20261223-ZZZZ', user, {}, deps())).status).toBe(404);
  });

  it('方法不對回 405', async () => {
    expect((await handleListTasks('PUT', user, {}, deps())).status).toBe(405);
    expect((await handleDeleteTask('GET', 'T-20261223-AB12', user, {}, deps())).status).toBe(405);
  });

  it('機器權杖不能操作派工單', async () => {
    expect((await handleListTasks('GET', { kind: 'machine', name: 'v2' }, {}, deps())).status).toBe(403);
    expect((await handleCreateTask(post({ title: 'a', assignee: 'grok' }), null, {}, deps())).status).toBe(403);
  });

  it('資料庫未設定回 503', async () => {
    expect((await handleListTasks('GET', user, {}, { db: { ok: false, reason: 'not_configured' } })).status).toBe(503);
  });

  it('資料庫錯誤回 502，不外洩連線字串', async () => {
    mem.failWith = new Error('postgres://user:secret@host/db');
    const res = await handleListTasks('GET', user, {}, deps());
    expect(res.status).toBe(502);
    expect(await res.text()).not.toMatch(/secret|postgres/);
  });

  it('回應不含登入者 Email', async () => {
    const res = await handleCreateTask(post({ title: 'a', assignee: 'grok' }), user, {}, deps());
    expect(await res.text()).not.toContain('owner@example.com');
  });
});

describe('複製派工指令', () => {
  it('包含編號、指派對象、期限、說明與核准要求', () => {
    const text = dispatchBlock({ id: 'T-20261223-AB12', title: '整理名單', assignee: 'claude', priority: 'high', dueDate: null, requiresApproval: true, description: '', status: 'todo', createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() });
    expect(text.split('\n')[0]).toBe('【MoltiAI 派工】');
    expect(text).toContain('任務編號：T-20261223-AB12');
    expect(text).toContain('指派給：Claude Pro／Duet');
    expect(text).toContain('截止日期：未指定');
    expect(text).toContain('需 Michael 核准才可對外執行：是');
  });
});

describe('未登入一律 401', () => {
  const SECRET = 'test-session-secret-0123456789abcdef-xyz';
  beforeEach(() => {
    vi.stubEnv('SESSION_SECRET', SECRET);
    vi.stubEnv('AUTH_ALLOWLIST', 'owner@example.com');
    vi.stubEnv('VERCEL_ENV', 'production');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('邊緣中介層：沒有憑證的派工單請求回 401', async () => {
    for (const [method, path] of [['GET', '/api/v2/board/tasks'], ['POST', '/api/v2/board/tasks'], ['PATCH', '/api/v2/board/tasks/T-20261223-AB12'], ['DELETE', '/api/v2/board/tasks/T-20261223-AB12'], ['GET', '/api/v2/agents/activity']] as const) {
      const res = edgeMiddleware(new Request('https://molti-ai-drab.vercel.app' + path, { method }));
      expect(res.status).toBe(401);
    }
  });

  it('Nitro 中介層：沒有登入的派工單請求回 401', async () => {
    const h3 = new H3();
    h3.use(authMiddleware);
    h3.get('/api/v2/board/tasks', () => ({ ok: true }));
    h3.post('/api/v2/board/tasks', () => ({ ok: true }));
    expect((await h3.request('http://127.0.0.1:3000/api/v2/board/tasks')).status).toBe(401);
    expect((await h3.request('http://127.0.0.1:3000/api/v2/board/tasks', { method: 'POST', headers: { origin: 'http://127.0.0.1:3000' } })).status).toBe(401);
  });

  it('登入後的寫入若沒有同源 Origin 會被擋（CSRF）', async () => {
    const h3 = new H3();
    h3.use(authMiddleware);
    h3.post('/api/v2/board/tasks', () => ({ ok: true }));
    const cookie = SESSION_COOKIE + '=' + createSessionToken('owner@example.com', SECRET);
    const res = await h3.request('http://127.0.0.1:3000/api/v2/board/tasks', { method: 'POST', headers: { cookie } });
    expect(res.status).toBe(403);
    const ok = await h3.request('http://127.0.0.1:3000/api/v2/board/tasks', { method: 'POST', headers: { cookie, origin: 'http://127.0.0.1:3000' } });
    expect(ok.status).toBe(200);
  });
});
