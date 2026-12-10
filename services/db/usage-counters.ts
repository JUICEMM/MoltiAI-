// usage_counters repository (budget guard counts). One row per workspace / service / Asia/Taipei day;
// the monthly figure is the SUM over the month. Every query is scoped by workspace_id.

import type { SqlClient } from './client';

export interface UsageKey {
  workspaceId: string;
  service: string;
  /** Asia/Taipei calendar day, YYYY-MM-DD. */
  day: string;
  /** First day of the same Asia/Taipei month, YYYY-MM-01. */
  monthStart: string;
}

export interface UsageTotals {
  daily: number;
  monthly: number;
}

export interface ReserveResult {
  allowed: boolean;
  /** Totals after the reservation (when allowed) or the current totals (when refused). */
  totals: UsageTotals;
}

const toInt = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
};

export async function getUsage(client: SqlClient, key: UsageKey): Promise<UsageTotals> {
  const rows = await client.query(
    `SELECT COALESCE(SUM(count) FILTER (WHERE usage_date = $3::date), 0)::int AS daily,
            COALESCE(SUM(count), 0)::int AS monthly
       FROM usage_counters
      WHERE workspace_id = $1 AND service = $2 AND usage_date >= $4::date AND usage_date <= $3::date`,
    [key.workspaceId, key.service, key.day, key.monthStart],
  );
  return { daily: toInt(rows[0]?.daily), monthly: toInt(rows[0]?.monthly) };
}

/**
 * Atomically adds 1 to today's counter only while both limits still have room.
 * The daily limit is enforced under the row lock taken by ON CONFLICT, so concurrent requests cannot
 * exceed it. The monthly check reads a snapshot, so heavy concurrency may overshoot it by at most the
 * number of in-flight requests (documented; acceptable for a free-tier guard).
 */
export async function reserveUsage(
  client: SqlClient,
  key: UsageKey,
  limits: { daily: number; monthly: number },
): Promise<ReserveResult> {
  const rows = await client.query(
    `WITH usage AS (
       SELECT COALESCE(SUM(count) FILTER (WHERE usage_date = $3::date), 0)::int AS daily,
              COALESCE(SUM(count), 0)::int AS monthly
         FROM usage_counters
        WHERE workspace_id = $1 AND service = $2 AND usage_date >= $4::date AND usage_date <= $3::date
     )
     INSERT INTO usage_counters AS u (workspace_id, service, usage_date, count)
     SELECT $1, $2, $3::date, 1 FROM usage WHERE usage.daily < $5 AND usage.monthly < $6
     ON CONFLICT (workspace_id, service, usage_date)
     DO UPDATE SET count = u.count + 1, updated_at = now() WHERE u.count < $5
     RETURNING u.count AS daily`,
    [key.workspaceId, key.service, key.day, key.monthStart, limits.daily, limits.monthly],
  );
  const totals = await getUsage(client, key);
  return { allowed: rows.length > 0, totals };
}
