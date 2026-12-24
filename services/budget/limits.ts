// Budget guard settings (Michael decision 6: free tiers only; stop and ask when a limit is reached).
// This file is the "free-tier limit settings file". Environment variables may override the numbers;
// an absent or invalid value falls back to the conservative defaults below — never to "unlimited".

export const SERVICE_IDS = [
  'deepseek',
  'openai',
  'gemini',
  'youtube',
  'render-worker',
  'codex-service',
  'copilot-service',
  'anthropic',
  'muse',
] as const;

export type ServiceId = (typeof SERVICE_IDS)[number];

export interface Limits {
  daily: number;
  monthly: number;
}

/** Conservative defaults, counted as allowed calls per Asia/Taipei day / month. */
export const DEFAULT_LIMITS: Readonly<Record<ServiceId, Limits>> = {
  deepseek: { daily: 20, monthly: 200 },
  openai: { daily: 10, monthly: 100 },
  gemini: { daily: 20, monthly: 300 },
  youtube: { daily: 30, monthly: 500 },
  'render-worker': { daily: 20, monthly: 200 },
  'codex-service': { daily: 10, monthly: 100 },
  'copilot-service': { daily: 10, monthly: 100 },
  anthropic: { daily: 10, monthly: 100 },
  muse: { daily: 20, monthly: 200 },
};

/** Warn (log + response header) at 80% of a limit; stop at 100%. */
export const WARN_RATIO = 0.8;

/** Upper bound accepted from environment variables, to catch typos such as an extra zero run. */
export const MAX_CONFIGURABLE_LIMIT = 100_000;

export const BUDGET_EXCEEDED_MESSAGE = '已達免費額度上限，需要 Michael 核准。';

export type Env = Readonly<Record<string, string | undefined>>;

export const envVarName = (service: ServiceId | 'default', period: 'daily' | 'monthly'): string =>
  `BUDGET_${service.toUpperCase().replace(/-/g, '_')}_${period.toUpperCase()}`;

function parseLimit(raw: string | undefined): number | null {
  const value = raw?.trim();
  if (!value || !/^\d{1,7}$/.test(value)) return null;
  const n = Number(value);
  return n <= MAX_CONFIGURABLE_LIMIT ? n : null;
}

/**
 * Resolution order per period: BUDGET_<SERVICE>_<PERIOD> → BUDGET_DEFAULT_<PERIOD> → DEFAULT_LIMITS.
 * A global default can only lower a built-in default, never raise it.
 */
export function resolveLimits(env: Env, service: ServiceId): Limits {
  const builtIn = DEFAULT_LIMITS[service];
  const pick = (period: 'daily' | 'monthly'): number => {
    const specific = parseLimit(env[envVarName(service, period)]);
    if (specific !== null) return specific;
    const global = parseLimit(env[envVarName('default', period)]);
    return global !== null ? Math.min(global, builtIn[period]) : builtIn[period];
  };
  return { daily: pick('daily'), monthly: pick('monthly') };
}

export const isServiceId = (value: string): value is ServiceId => (SERVICE_IDS as readonly string[]).includes(value);
