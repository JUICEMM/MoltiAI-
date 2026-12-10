// Budget guard: every call that may cost money or consume a free-tier quota must pass here first.
// Fail closed: no database → 503; database error → 503; limit reached → 429 + audit record.
// Nothing here ever upgrades a plan, enables billing or retries on a paid path.

import type { DbAccess, SqlClient } from '../db/client';
import { insertTaskAudit, type ActorKind } from '../db/task-audit';
import { getUsage, reserveUsage, type UsageTotals } from '../db/usage-counters';
import { BUDGET_EXCEEDED_MESSAGE, resolveLimits, WARN_RATIO, type Env, type Limits, type ServiceId } from './limits';
import { taipeiDay, taipeiMonthStart } from './time';

export interface BudgetRequest {
  workspaceId: string;
  route: string;
  services: readonly ServiceId[];
  target: string | null;
  taskKey: string | null;
  actorKind: ActorKind;
}

export interface ServiceUsage {
  service: ServiceId;
  limits: Limits;
  totals: UsageTotals;
}

export type BudgetDecision =
  | { ok: true; client: SqlClient; usage: ServiceUsage[]; warnings: ServiceId[] }
  | { ok: false; status: 429 | 503; code: 'budget_exceeded' | 'database_not_configured' | 'budget_check_failed'; message: string };

export const DB_NOT_CONFIGURED_MESSAGE = '資料庫未設定（DATABASE_URL），需計費或耗用額度的動作已停止。';
export const BUDGET_CHECK_FAILED_MESSAGE = '無法確認用量額度（資料庫錯誤），本次動作已停止。';

const log = (event: string, fields: Record<string, unknown>): void => {
  console.warn(JSON.stringify({ event, ...fields }));
};

const exceeded = (totals: UsageTotals, limits: Limits): 'daily' | 'monthly' | null =>
  totals.daily >= limits.daily ? 'daily' : totals.monthly >= limits.monthly ? 'monthly' : null;

const nearLimit = (totals: UsageTotals, limits: Limits): boolean =>
  totals.daily >= limits.daily * WARN_RATIO || totals.monthly >= limits.monthly * WARN_RATIO;

/** Checks every service the request will use and reserves one unit of each. */
export async function checkBudget(db: DbAccess, env: Env, req: BudgetRequest, now = new Date()): Promise<BudgetDecision> {
  if (!db.ok) {
    log('budget_guard_blocked', { route: req.route, reason: 'database_not_configured' });
    return { ok: false, status: 503, code: 'database_not_configured', message: DB_NOT_CONFIGURED_MESSAGE };
  }
  const client = db.client;
  const day = taipeiDay(now);
  const monthStart = taipeiMonthStart(now);

  const block = async (service: ServiceId, limits: Limits, totals: UsageTotals): Promise<BudgetDecision> => {
    const period = exceeded(totals, limits) ?? 'daily';
    log('budget_guard_blocked', { route: req.route, service, period, limit: limits[period], used: totals[period] });
    try {
      await insertTaskAudit(client, {
        workspaceId: req.workspaceId,
        route: req.route,
        services: req.services,
        target: req.target,
        taskKey: req.taskKey,
        status: 'blocked_budget',
        httpStatus: 429,
        actorKind: req.actorKind,
        detail: { service, period, limit: limits[period], used: totals[period] },
        occurredAt: now,
      });
    } catch {
      log('task_audit_write_failed', { route: req.route, status: 'blocked_budget' });
    }
    return { ok: false, status: 429, code: 'budget_exceeded', message: BUDGET_EXCEEDED_MESSAGE };
  };

  try {
    const plan = req.services.map((service) => ({ service, limits: resolveLimits(env, service) }));
    // Pre-check all services first so a request that would be refused does not consume other quotas.
    for (const { service, limits } of plan) {
      const totals = await getUsage(client, { workspaceId: req.workspaceId, service, day, monthStart });
      if (exceeded(totals, limits)) return await block(service, limits, totals);
    }
    const usage: ServiceUsage[] = [];
    for (const { service, limits } of plan) {
      const result = await reserveUsage(client, { workspaceId: req.workspaceId, service, day, monthStart }, limits);
      if (!result.allowed) return await block(service, limits, result.totals);
      usage.push({ service, limits, totals: result.totals });
    }
    const warnings = usage.filter((u) => nearLimit(u.totals, u.limits)).map((u) => u.service);
    if (warnings.length) log('budget_guard_warning', { route: req.route, services: warnings });
    return { ok: true, client, usage, warnings };
  } catch {
    log('budget_guard_blocked', { route: req.route, reason: 'budget_check_failed' });
    return { ok: false, status: 503, code: 'budget_check_failed', message: BUDGET_CHECK_FAILED_MESSAGE };
  }
}

/** Records the outcome of a call that passed the guard. Best effort: never changes the response. */
export async function recordOutcome(
  client: SqlClient,
  req: BudgetRequest,
  outcome: { status: string; httpStatus: number; detail?: Record<string, string | number | boolean | null> },
  now = new Date(),
): Promise<boolean> {
  try {
    await insertTaskAudit(client, {
      workspaceId: req.workspaceId,
      route: req.route,
      services: req.services,
      target: req.target,
      taskKey: req.taskKey,
      status: outcome.status,
      httpStatus: outcome.httpStatus,
      actorKind: req.actorKind,
      detail: outcome.detail,
      occurredAt: now,
    });
    return true;
  } catch {
    log('task_audit_write_failed', { route: req.route, status: outcome.status });
    return false;
  }
}
