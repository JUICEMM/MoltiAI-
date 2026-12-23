import { describe, expect, it } from 'vitest';
import { handleGetCoordinator, handleSetCoordinator } from '../server/lib/board/coordinator-handler';
import { COORDINATOR_OPTIONS, dispatchBlock } from '../src/board/tasks';
import type { Row, SqlClient } from '../services/db/client';
import type { BoardTask } from '../src/board/tasks';

class MemorySettingsDb implements SqlClient {
  store = new Map<string, string>();
  statements: string[] = [];
  failWith: Error | null = null;
  async query(text: string, params: readonly unknown[] = []): Promise<Row[]> {
    const sql = text.replace(/\s+/g, ' ').trim();
    this.statements.push(sql);
    if (this.failWith) throw this.failWith;
    if (sql.startsWith('CREATE TABLE IF NOT EXISTS board_settings')) return [];
    if (sql.startsWith('SELECT value, updated_at FROM board_settings')) {
      const v = this.store.get(params[0] + '|' + params[1]);
      return v === undefined ? [] : [{ value: v, updated_at: '2026-12-23T06:00:00.000Z' }];
    }
    if (sql.startsWith('INSERT INTO board_settings')) {
      this.store.set(params[0] + '|' + params[1], String(params[2]));
      return [{ value: params[2], updated_at: '2026-12-23T06:30:00.000Z' }];
    }
    throw new Error('unexpected SQL');
  }
}

const user = { kind: 'user', email: 'owner@example.com', issuedAt: 0, expiresAt: 4102444800 } as const;
const put = (body: unknown) => new Request('http://127.0.0.1/api/v2/board/coordinator', { method: 'PUT', body: JSON.stringify(body) });
const data = async (res: Response) => ((await res.json()) as { data: { coordinator: string | null } }).data;

describe('協調中心主持人', () => {
  it('可選七位成員加探吉', () => {
    expect(COORDINATOR_OPTIONS.map((c) => c.id)).toEqual(['grok', 'chatgpt', 'claude', 'gemini', 'muse', 'copilot', 'deepseek', 'tanji']);
  });

  it('尚未設定時回 null；設定後可讀回，任何 AI 都能當主持人', async () => {
    const mem = new MemorySettingsDb();
    const deps = { db: { ok: true as const, client: mem } };
    expect((await data(await handleGetCoordinator('GET', user, {}, deps))).coordinator).toBeNull();
    for (const c of COORDINATOR_OPTIONS) {
      const res = await handleSetCoordinator(put({ coordinator: c.id }), user, {}, deps);
      expect(res.status).toBe(200);
      expect((await data(await handleGetCoordinator('GET', user, {}, deps))).coordinator).toBe(c.id);
    }
    expect(mem.statements.some((s) => s.startsWith('CREATE TABLE IF NOT EXISTS board_settings'))).toBe(true);
  });

  it('不在清單中的值回 400，不寫入', async () => {
    const mem = new MemorySettingsDb();
    const deps = { db: { ok: true as const, client: mem } };
    expect((await handleSetCoordinator(put({ coordinator: 'manus' }), user, {}, deps)).status).toBe(400);
    expect((await handleSetCoordinator(put({}), user, {}, deps)).status).toBe(400);
    expect((await handleSetCoordinator(new Request('http://x', { method: 'PUT', body: 'x' }), user, {}, deps)).status).toBe(400);
    expect(mem.store.size).toBe(0);
  });

  it('方法不對 405、機器權杖 403、資料庫未設定 503、錯誤不外洩', async () => {
    const mem = new MemorySettingsDb();
    const deps = { db: { ok: true as const, client: mem } };
    expect((await handleGetCoordinator('POST', user, {}, deps)).status).toBe(405);
    expect((await handleSetCoordinator(new Request('http://x', { method: 'POST' }), user, {}, deps)).status).toBe(405);
    expect((await handleGetCoordinator('GET', { kind: 'machine', name: 'v2' }, {}, deps)).status).toBe(403);
    expect((await handleGetCoordinator('GET', user, {}, { db: { ok: false, reason: 'not_configured' } })).status).toBe(503);
    mem.failWith = new Error('postgres://u:secret@h/db');
    const res = await handleGetCoordinator('GET', user, {}, { db: { ok: true, client: mem } });
    expect([502, 503]).toContain(res.status);
    expect(await res.text()).not.toMatch(/secret|postgres/);
  });

  it('複製派工指令會帶上目前的協調中心主持人', () => {
    const task: BoardTask = { id: 'T-20261223-AB12', title: 'a', assignee: 'muse', priority: 'low', dueDate: null, requiresApproval: true, description: '', status: 'todo', createdAt: '', updatedAt: '' };
    expect(dispatchBlock(task, 'muse')).toContain('協調中心主持人：Muse AI');
    expect(dispatchBlock(task, null)).toContain('協調中心主持人：尚未指定');
    expect(dispatchBlock(task)).not.toContain('協調中心主持人');
  });
});
