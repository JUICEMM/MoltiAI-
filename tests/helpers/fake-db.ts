// In-memory stand-in for Neon used only by unit tests. It recognises the exact statements issued by
// services/db/*.ts and reproduces their semantics; anything else throws so new SQL cannot go untested.

import type { Row, SqlClient } from '../../services/db/client';

export interface AuditRow {
  workspace_id: string;
  occurred_at: string;
  route: string;
  services: string[];
  target: string | null;
  task_key: string | null;
  status: string;
  http_status: number | null;
  actor_kind: string;
  detail: Record<string, unknown>;
}

export class FakeDb implements SqlClient {
  audit: AuditRow[] = [];
  /** key: workspace|service|YYYY-MM-DD → count */
  counters = new Map<string, number>();
  queries: { text: string; params: readonly unknown[] }[] = [];
  failWith: Error | null = null;

  private sum(workspace: string, service: string, day: string, monthStart: string) {
    let daily = 0;
    let monthly = 0;
    for (const [key, count] of this.counters) {
      const [w, s, d] = key.split('|');
      if (w !== workspace || s !== service || d < monthStart || d > day) continue;
      monthly += count;
      if (d === day) daily += count;
    }
    return { daily, monthly };
  }

  async query(text: string, params: readonly unknown[] = []): Promise<Row[]> {
    this.queries.push({ text, params });
    if (this.failWith) throw this.failWith;
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql.startsWith('INSERT INTO task_audit')) {
      const [workspace_id, occurred_at, route, services, target, task_key, status, http_status, actor_kind, detail] = params;
      this.audit.push({
        workspace_id: String(workspace_id),
        occurred_at: String(occurred_at),
        route: String(route),
        services: services as string[],
        target: (target as string | null) ?? null,
        task_key: (task_key as string | null) ?? null,
        status: String(status),
        http_status: (http_status as number | null) ?? null,
        actor_kind: String(actor_kind),
        detail: JSON.parse(String(detail)) as Record<string, unknown>,
      });
      return [];
    }
    if (sql.startsWith('WITH usage AS') && sql.includes('INSERT INTO usage_counters')) {
      const [w, s, day, monthStart, dailyLimit, monthlyLimit] = params as [string, string, string, string, number, number];
      const { daily, monthly } = this.sum(w, s, day, monthStart);
      if (daily >= dailyLimit || monthly >= monthlyLimit) return [];
      const key = `${w}|${s}|${day}`;
      const next = (this.counters.get(key) ?? 0) + 1;
      this.counters.set(key, next);
      return [{ daily: next }];
    }
    if (sql.startsWith('SELECT COALESCE(SUM(count)') && sql.includes('FROM usage_counters')) {
      const [w, s, day, monthStart] = params as [string, string, string, string];
      return [this.sum(w, s, day, monthStart)];
    }
    if (sql.startsWith('SELECT id, workspace_id') && sql.includes('FROM task_audit')) {
      const [w, limit] = params as [string, number];
      return this.audit
        .map((row, i) => ({ id: i + 1, ...row }))
        .filter((row) => row.workspace_id === w)
        .reverse()
        .slice(0, limit);
    }
    throw new Error(`FakeDb: unexpected SQL: ${sql.slice(0, 80)}`);
  }
}
