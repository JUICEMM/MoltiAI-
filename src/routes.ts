// URL routes for the V2 shell (no router library). Pure functions only, so they are unit-tested in Node.

/** V2-M1：七位 AI 成員（2026-12-23）。舊網址 /agents/codex 導向 /agents/chatgpt。 */
export const AGENT_IDS = ['grok', 'chatgpt', 'claude', 'gemini', 'muse', 'copilot', 'deepseek'] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export type RouteMatch =
  | { name: 'home' }
  | { name: 'board' }
  | { name: 'meeting' }
  | { name: 'kpi' }
  | { name: 'war-room' }
  | { name: 'leads' }
  | { name: 'video-analysis' }
  | { name: 'video-factory' }
  | { name: 'filmora' }
  | { name: 'vidgo' }
  | { name: 'org' }
  | { name: 'deepseek' }
  | { name: 'agent'; agentId: AgentId }
  | { name: 'not-found' };

/** Sidebar order fixed by CLAUDE_HANDOFF section 6. */
export const NAV_ITEMS = [
  { path: '/board', label: '整合看板' },
  { path: '/meeting', label: '會議室' },
  { path: '/', label: 'Command Center' },
  { path: '/kpi', label: 'KPI' },
  { path: '/war-room', label: 'Sales War Room' },
  { path: '/leads', label: '找潛在客戶' },
  { path: '/video-analysis', label: 'ANALYZE URL' },
  { path: '/video-factory', label: 'SCRIPT / 15S VIDEO' },
  { path: '/filmora', label: 'Filmora' },
  { path: '/vidgo', label: 'Vidgo' },
  { path: '/org', label: 'AI 組織' },
] as const;

const STATIC_ROUTES: Record<string, RouteMatch> = {
  '/': { name: 'home' },
  '/board': { name: 'board' },
  '/meeting': { name: 'meeting' },
  '/kpi': { name: 'kpi' },
  '/war-room': { name: 'war-room' },
  '/leads': { name: 'leads' },
  '/video-analysis': { name: 'video-analysis' },
  '/video-factory': { name: 'video-factory' },
  '/filmora': { name: 'filmora' },
  '/vidgo': { name: 'vidgo' },
  '/org': { name: 'org' },
  '/deepseek': { name: 'deepseek' },
};

/** Old in-app view names (before V2 there was no URL routing; views lived in React state). */
export const LEGACY_VIEW_ROUTES: Readonly<Record<string, string>> = {
  dashboard: '/',
  sales: '/war-room',
  agents: '/org',
  management: '/org',
  analyze: '/video-analysis',
  create: '/video-factory',
  'video-factory': '/video-factory',
};

export function normalizePath(pathname: string): string {
  const trimmed = pathname.replace(/\/{2,}/g, '/');
  if (trimmed.length > 1 && trimmed.endsWith('/')) return trimmed.slice(0, -1);
  return trimmed || '/';
}

export function matchRoute(pathname: string): RouteMatch {
  const path = normalizePath(pathname);
  const fixed = STATIC_ROUTES[path];
  if (fixed) return fixed;
  const agent = /^\/agents\/([a-z]+)$/.exec(path);
  if (agent && agent[1] === 'codex') return { name: 'agent', agentId: 'chatgpt' };
  if (agent && (AGENT_IDS as readonly string[]).includes(agent[1])) return { name: 'agent', agentId: agent[1] as AgentId };
  return { name: 'not-found' };
}

/**
 * Returns where an old-style URL should go (`?view=…`, `/dashboard`, `?intake=1`, trailing slash),
 * or null when the URL is already canonical. Keeps unrelated query parameters.
 */
export function resolveLegacyUrl(pathname: string, search: string): string | null {
  const params = new URLSearchParams(search);
  const path = normalizePath(pathname);
  let target = path;

  const view = params.get('view');
  if (view && view in LEGACY_VIEW_ROUTES) {
    target = LEGACY_VIEW_ROUTES[view];
    params.delete('view');
  } else {
    const legacyName = path.slice(1);
    if (legacyName in LEGACY_VIEW_ROUTES && !(path in STATIC_ROUTES)) target = LEGACY_VIEW_ROUTES[legacyName];
  }
  // The old home page opened the sales intake form with ?intake=1; the form now lives in the War Room.
  if (target === '/' && params.get('intake') === '1') target = '/war-room';

  const query = params.toString();
  const next = `${target}${query ? `?${query}` : ''}`;
  const current = `${pathname}${search}`;
  return next === current || (target === pathname && `?${query}` === search) ? null : next;
}

/** Only same-site paths may be used as a post-login return target. */
export function safeReturnTo(pathAndSearch: string): string {
  return /^\/(?!\/)[^\s\\]*$/.test(pathAndSearch) && !pathAndSearch.startsWith('/api/') ? pathAndSearch : '/';
}
