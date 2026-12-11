// Usage metering + audit for API routes that call AI models or external services.
// Each route declares which billable services a request will use; the bridge runs the budget guard
// before the legacy handler and writes a task_audit row afterwards. Missing DATABASE_URL → 503.

import { getSqlClient, type DbAccess, type Env } from '../../services/db/client';
import type { ActorKind } from '../../services/db/task-audit';
import { checkBudget, DB_NOT_CONFIGURED_MESSAGE, recordOutcome, type BudgetRequest } from '../../services/budget/guard';
import type { ServiceId } from '../../services/budget/limits';
import type { Principal } from './auth/authorize';
import { workspaceIdFor } from './workspace';

/** The Vercel-style request object built by server/lib/legacy-bridge.mjs. */
export interface LegacyRequest {
  method: string;
  headers: Record<string, string>;
  url: string;
  body?: unknown;
  query?: Record<string, unknown>;
}

export interface MeterPlan {
  services: ServiceId[];
  target: string | null;
  taskKey: string | null;
}

export interface MeterSpec {
  route: string;
  /** null → this request makes no billable call and is not audited (e.g. GET status, invalid input). */
  plan(req: LegacyRequest, env: Env, principal: Principal | null | undefined): MeterPlan | null;
}

export type MeterGate =
  | { ok: true; warnings: ServiceId[]; finish(httpStatus: number, body: unknown): Promise<void> }
  | { ok: false; status: number; body: { ok: false; error: { code: string; message: string } } };

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const plan = (services: ServiceId[], extra: Partial<MeterPlan> = {}): MeterPlan => ({
  services,
  target: null,
  taskKey: null,
  ...extra,
});

function videoPlatform(url: string): 'youtube' | 'manual-only' | 'other' | null {
  if (!url.trim()) return null;
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    if (host.includes('youtube.com') || host.includes('youtu.be')) return 'youtube';
    if (host.includes('douyin.com') || host.includes('xiaohongshu.com') || host.includes('xhslink.com')) return 'manual-only';
    return 'other';
  } catch {
    return null;
  }
}

const GROK_TARGETS = new Set(['codex', 'chatgpt', 'gemini', 'copilot']);

function grokTargetService(target: string, env: Env): ServiceId {
  if (target === 'gemini') return 'gemini';
  if (target === 'copilot') return 'copilot-service';
  if (target === 'codex' && env.CODEX_TASK_SERVICE_URL && env.CODEX_TASK_SERVICE_TOKEN) return 'codex-service';
  return 'openai';
}

export const METER_SPECS: {
  agentsRun: MeterSpec;
  videoAnalyze: MeterSpec;
  videoCompetitors: MeterSpec;
  grokTasks: MeterSpec;
  videoRender: MeterSpec;
  smokeWorker(route: string): MeterSpec;
} = {
  /** POST /api/agents/run → DeepSeek chat completion. GET only reports configuration. */
  agentsRun: {
    route: 'POST /api/agents/run',
    plan(req) {
      if (req.method !== 'POST') return null;
      return text(record(req.body).prompt).trim() ? plan(['deepseek']) : null;
    },
  },
  /** POST /api/video/analyze → DeepSeek, plus Render worker metadata and YouTube search when applicable. */
  videoAnalyze: {
    route: 'POST /api/video/analyze',
    plan(req) {
      if (req.method !== 'POST') return null;
      const body = record(req.body);
      const url = text(body.url);
      if (!url.trim() && !text(body.title).trim() && !text(body.description).trim()) return null;
      const platform = videoPlatform(url);
      const services: ServiceId[] = ['deepseek'];
      if (platform === 'youtube' || platform === 'other') services.push('render-worker');
      if (platform === 'youtube') services.push('youtube');
      return plan(services);
    },
  },
  /** GET /api/video/competitors → YouTube Data API (or public YouTube search). */
  videoCompetitors: {
    route: 'GET /api/video/competitors',
    plan(req) {
      return req.method === 'GET' ? plan(['youtube']) : null;
    },
  },
  /** POST /api/grok/tasks → dispatch to OpenAI / Gemini / task services. Always audited (M0-d). */
  grokTasks: {
    route: 'POST /api/grok/tasks',
    plan(req, env, principal) {
      if (req.method !== 'POST') return null;
      const body = record(req.body);
      const target = text(body.target);
      const taskKey = text(body.task_key).trim().slice(0, 200) || null;
      const knownTarget = GROK_TARGETS.has(target) ? target : null;
      // The legacy handler only dispatches for the GROK_API_TOKEN caller; others are rejected before any call.
      const grokCaller = principal?.kind === 'machine' && principal.name === 'grok';
      const dispatchable = grokCaller && knownTarget !== null && body.mode === 'review_only' && text(body.prompt).trim() !== '';
      // Invalid requests are still audited (status from the handler) but consume no quota.
      return plan(dispatchable ? [grokTargetService(target, env)] : [], { target: knownTarget, taskKey });
    },
  },
  /** POST /api/video/render → Render worker /render (server-side proxy; the browser never calls the worker). */
  videoRender: {
    route: 'POST /api/video/render',
    plan(req) {
      return req.method === 'POST' ? plan(['render-worker']) : null;
    },
  },
  /** Legacy smoke endpoints that call the Render worker directly (non-production, machine-only). */
  smokeWorker: (route: string): MeterSpec => ({
    route,
    plan(req) {
      return req.method === 'OPTIONS' ? null : plan(['render-worker']);
    },
  }),
};

const SHORT_CODE = /^[a-z][a-z0-9_]{0,39}$/;

/** Maps a handler response to an audit status without storing any response content. */
export function outcomeOf(httpStatus: number, body: unknown): { status: string; detail: Record<string, string> } {
  const obj = record(body);
  if (httpStatus >= 200 && httpStatus < 300) {
    const status = text(obj.status);
    return { status: SHORT_CODE.test(status) ? status : 'succeeded', detail: {} };
  }
  const nested = record(obj.error);
  const code = [text(obj.error), text(nested.code)].find((c) => SHORT_CODE.test(c));
  return { status: 'failed', detail: code ? { error: code } : {} };
}

const actorKind = (principal: Principal | null | undefined): ActorKind =>
  principal?.kind === 'user' ? 'user' : principal?.kind === 'machine' ? 'machine' : 'anonymous';

const deny = (status: number, code: string, message: string): MeterGate => ({
  ok: false,
  status,
  body: { ok: false, error: { code, message } },
});

export async function meterBefore(
  spec: MeterSpec,
  req: LegacyRequest,
  principal: Principal | null | undefined,
  env: Env,
  options: { db?: DbAccess; now?: () => Date } = {},
): Promise<MeterGate | null> {
  const p = spec.plan(req, env, principal);
  if (!p) return null;
  const workspaceId = workspaceIdFor(principal);
  if (!workspaceId) return deny(401, 'unauthenticated', 'Authentication required.');
  const now = options.now ?? (() => new Date());
  const db = options.db ?? getSqlClient(env);
  const budgetReq: BudgetRequest = {
    workspaceId,
    route: spec.route,
    services: p.services,
    target: p.target,
    taskKey: p.taskKey,
    actorKind: actorKind(principal),
  };

  let warnings: ServiceId[] = [];
  let client;
  if (p.services.length > 0) {
    const decision = await checkBudget(db, env, budgetReq, now());
    if (!decision.ok) return deny(decision.status, decision.code, decision.message);
    client = decision.client;
    warnings = decision.warnings;
  } else {
    // Audit-only request (no billable call): the audit trail still needs the database.
    if (!db.ok) return deny(503, 'database_not_configured', DB_NOT_CONFIGURED_MESSAGE);
    client = db.client;
  }

  const auditClient = client;
  return {
    ok: true,
    warnings,
    async finish(httpStatus, body) {
      const outcome = outcomeOf(httpStatus, body);
      await recordOutcome(auditClient, budgetReq, { ...outcome, httpStatus }, now());
    },
  };
}
