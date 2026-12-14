// Acceptance helper (ACCEPTANCE A-VIEWPORT / A-DARK / A-ROUTE): every V2 route at 375×812 and 1440×900.
// Usage:  node scripts/accept/viewport.mjs <BASE> [OUT_DIR]
//   BASE                      e.g. https://<preview-domain> or http://127.0.0.1:3999
//   OUT_DIR                   screenshots + report.json (default: evidence/)
// Optional environment (values are never printed):
//   VERCEL_PROTECTION_BYPASS  sent as x-vercel-protection-bypass
//   MOLTI_SESSION_COOKIE      value of the signed-in session cookie, to check pages behind Google sign-in
//   PLAYWRIGHT_CHANNEL        e.g. msedge or chrome to use an installed browser instead of Playwright's Chromium
// Read-only: it only loads pages and GET /api/v2/health; it never submits forms or calls paid endpoints.
/* global document, getComputedStyle, HTMLInputElement */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const base = (process.argv[2] || process.env.ACCEPT_BASE || '').replace(/\/$/, '');
const outDir = process.argv[3] || 'evidence';
if (!/^https?:\/\//.test(base)) {
  console.error('Usage: node scripts/accept/viewport.mjs <BASE_URL> [OUT_DIR]');
  process.exit(2);
}

const ROUTES = [
  ['/', 'page-home'],
  ['/kpi', 'page-kpi'],
  ['/war-room', 'page-war-room'],
  ['/video-analysis', null],
  ['/video-factory', null],
  ['/filmora', 'page-filmora'],
  ['/vidgo', 'page-vidgo'],
  ['/org', 'page-org'],
  ['/agents/grok', 'page-agent-grok'],
  ['/agents/codex', 'page-agent-codex'],
  ['/agents/gemini', 'page-agent-gemini'],
  ['/this-page-does-not-exist', 'page-not-found'],
];
const VIEWPORTS = [['m375', 375, 812], ['d1440', 1440, 900]];

const headers = {};
if (process.env.VERCEL_PROTECTION_BYPASS) headers['x-vercel-protection-bypass'] = process.env.VERCEL_PROTECTION_BYPASS;
if (process.env.MOLTI_SESSION_COOKIE) headers.cookie = `__Host-molti_session=${process.env.MOLTI_SESSION_COOKIE}`;
const signedIn = Boolean(process.env.MOLTI_SESSION_COOKIE);

/** Runs in the page: layout, tap targets and dark-theme checks. */
function measure() {
  const lum = (r, g, b) => {
    const f = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const parse = (color) => { const m = color.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(',').map(Number); return { r, g, b, a }; };
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const describe = (el) => `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? '.' + el.className.split(' ').filter(Boolean).join('.') : ''}`;
  const small = [...document.querySelectorAll('a,button,input,select,textarea,[role=button]')]
    .filter((el) => visible(el))
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width < 44 || r.height < 44; })
    .filter((el) => !(el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type)))
    .map((el) => { const r = el.getBoundingClientRect(); return `${describe(el)} ${Math.round(r.width)}x${Math.round(r.height)}`; });
  const lightBlocks = [...document.querySelectorAll('body *')]
    .filter((el) => !['IMG', 'VIDEO', 'CANVAS', 'SCRIPT', 'STYLE'].includes(el.tagName) && !(el.namespaceURI || '').includes('svg') && visible(el))
    .filter((el) => { const c = parse(getComputedStyle(el).backgroundColor); return c && c.a > 0.5 && lum(c.r, c.g, c.b) > 0.5; })
    .map(describe);
  return {
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
    themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null,
    smallTargets: small,
    lightBlocks,
    testIds: [...document.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid')),
    textLength: (document.body.innerText || '').trim().length,
  };
}

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
const results = [];
let failed = 0;

const health = await (async () => {
  const ctx = await browser.newContext({ extraHTTPHeaders: headers });
  try {
    const res = await ctx.request.get(`${base}/api/v2/health`);
    const body = await res.json().catch(() => null);
    return { status: res.status(), json: Boolean(body), keys: body ? Object.keys(body).sort() : [] };
  } finally { await ctx.close(); }
})();
const healthOk = health.status === 200 && health.json;
if (!healthOk) failed += 1;
console.log(`${healthOk ? 'PASS' : 'FAIL'}  GET /api/v2/health -> ${health.status} json=${health.json} keys=${health.keys.join(',')}`);

for (const [route, expectedTestId] of ROUTES) {
  for (const [name, width, height] of VIEWPORTS) {
    const ctx = await browser.newContext({ viewport: { width, height }, extraHTTPHeaders: headers, colorScheme: 'dark' });
    const page = await ctx.newPage();
    const response = await page.goto(base + route, { waitUntil: 'load', timeout: 45000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(500);
    const m = await page.evaluate(measure);
    const file = join(outDir, `${route === '/' ? 'home' : route.replace(/^\//, '').replace(/\W+/g, '_')}-${name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    const want = signedIn ? expectedTestId : 'login-page';
    const rendered = want ? m.testIds.includes(want) : m.textLength > 0;
    const problems = [];
    if ((response?.status() ?? 0) !== 200) problems.push(`HTTP ${response?.status()}`);
    if (m.scrollWidth > width) problems.push(`scrollWidth ${m.scrollWidth} > ${width}`);
    if (m.colorScheme !== 'dark') problems.push(`color-scheme ${m.colorScheme}`);
    if (m.lightBlocks.length) problems.push(`${m.lightBlocks.length} light blocks`);
    if (m.smallTargets.length) problems.push(`${m.smallTargets.length} tap targets < 44px`);
    if (!rendered) problems.push(`expected [data-testid=${want}]`);
    if (problems.length) failed += 1;
    results.push({ route, viewport: name, status: response?.status() ?? null, ...m, screenshot: file, problems });
    console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${route.padEnd(26)} ${name.padEnd(6)} sw=${m.scrollWidth}/${width} small=${m.smallTargets.length} light=${m.lightBlocks.length}${problems.length ? '  ' + problems.join('; ') : ''}`);
    await ctx.close();
  }
}
await browser.close();
writeFileSync(join(outDir, 'report.json'), JSON.stringify({ base, signedIn, health, results }, null, 2));
console.log(`\n${failed ? `${failed} check(s) failed` : 'all checks passed'} — report: ${join(outDir, 'report.json')}`);
process.exit(failed ? 1 : 0);
