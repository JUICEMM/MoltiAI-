import { describe, expect, it } from 'vitest';
import { matchRoute, NAV_ITEMS, normalizePath, resolveLegacyUrl, safeReturnTo } from '../src/routes';

describe('matchRoute', () => {
  it.each([
    ['/', 'home'],
    ['/kpi', 'kpi'],
    ['/meeting', 'meeting'],
    ['/meeting/', 'meeting'],
    ['/war-room', 'war-room'],
    ['/leads', 'leads'],
    ['/video-analysis', 'video-analysis'],
    ['/video-factory', 'video-factory'],
    ['/filmora', 'filmora'],
    ['/vidgo', 'vidgo'],
    ['/org', 'org'],
    ['/deepseek', 'deepseek'],
    ['/deepseek/', 'deepseek'],
    ['/kpi/', 'kpi'],
  ])('%s -> %s', (path, name) => {
    expect(matchRoute(path).name).toBe(name);
  });

  it('matches the seven AI member pages; old /agents/codex opens ChatGPT', () => {
    for (const id of ['grok', 'chatgpt', 'claude', 'gemini', 'muse', 'copilot', 'deepseek']) {
      expect(matchRoute('/agents/' + id)).toEqual({ name: 'agent', agentId: id });
    }
    expect(matchRoute('/agents/codex')).toEqual({ name: 'agent', agentId: 'chatgpt' });
    expect(matchRoute('/agents/manus').name).toBe('not-found');
    expect(matchRoute('/agents').name).toBe('not-found');
  });

  it('unknown paths are 404, never the home page', () => {
    expect(matchRoute('/does-not-exist').name).toBe('not-found');
    expect(matchRoute('/api/v2/health').name).toBe('not-found');
  });
});

describe('legacy URLs', () => {
  it.each([
    ['/', '?view=dashboard', '/'],
    ['/', '?view=sales', '/war-room'],
    ['/', '?view=agents', '/org'],
    ['/', '?view=management', '/org'],
    ['/', '?view=analyze', '/video-analysis'],
    ['/', '?view=create', '/video-factory'],
    ['/', '?view=video-factory', '/video-factory'],
    ['/dashboard', '', '/'],
    ['/sales', '', '/war-room'],
    ['/analyze', '', '/video-analysis'],
    ['/create', '', '/video-factory'],
    ['/', '?intake=1', '/war-room?intake=1'],
    ['/kpi/', '', '/kpi'],
  ])('%s%s -> %s', (path, search, expected) => {
    expect(resolveLegacyUrl(path, search)).toBe(expected);
  });

  it('canonical URLs are left alone', () => {
    expect(resolveLegacyUrl('/', '')).toBeNull();
    expect(resolveLegacyUrl('/war-room', '?intake=1')).toBeNull();
    expect(resolveLegacyUrl('/video-factory', '')).toBeNull();
    expect(resolveLegacyUrl('/agents/grok', '')).toBeNull();
  });

  it('keeps unrelated query parameters', () => {
    expect(resolveLegacyUrl('/', '?view=analyze&utm=x')).toBe('/video-analysis?utm=x');
  });
});

describe('helpers', () => {
  it('normalizes duplicate and trailing slashes', () => {
    expect(normalizePath('//kpi//')).toBe('/kpi');
    expect(normalizePath('/')).toBe('/');
  });

  it('only allows same-site, non-API return targets', () => {
    expect(safeReturnTo('/war-room?intake=1')).toBe('/war-room?intake=1');
    expect(safeReturnTo('//evil.example')).toBe('/');
    expect(safeReturnTo('https://evil.example')).toBe('/');
    expect(safeReturnTo('/api/auth/logout')).toBe('/');
  });

  it('sidebar follows the handoff order', () => {
    expect(NAV_ITEMS.map((item) => item.label)).toEqual([
      '整合看板', '會議室', 'Command Center', 'KPI', 'Sales War Room', '找潛在客戶', 'ANALYZE URL', 'SCRIPT / 15S VIDEO', 'Filmora', 'Vidgo', 'AI 組織',
    ]);
  });
});
