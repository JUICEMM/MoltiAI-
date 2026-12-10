import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import { nitro } from 'nitro/vite';
import { workflow } from 'workflow/vite';
import { API_CSP, BASE_SECURITY_HEADERS, buildHtmlCsp } from './server/lib/security-headers.ts';

// Build metadata for the public GET /api/v2/health (commit SHA and build time only).
function buildCommit() {
  const fromVercel = process.env.VERCEL_GIT_COMMIT_SHA?.trim();
  if (fromVercel) return fromVercel;
  try {
    return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || null;
  } catch {
    return null;
  }
}

// The SPA still talks to the video worker directly until the worker is moved behind the API (V2-M0 segment 6).
// Only the worker's origin is added to connect-src; it is already public (VITE_ variables ship in the bundle).
function workerOrigins() {
  const origins = new Set(['https://molti-ai-worker.onrender.com']);
  const configured = process.env.VITE_VIDEO_WORKER_URL;
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === 'https:' || url.hostname === 'localhost' || url.hostname === '127.0.0.1') origins.add(url.origin);
    } catch {}
  }
  if (!process.env.VERCEL) origins.add('http://localhost:8787');
  return [...origins];
}

export default defineConfig({
  plugins: [nitro(), ...workflow()],
  nitro: {
    serverDir: './server',
    replace: {
      'globalThis.__MOLTI_BUILD_COMMIT__': JSON.stringify(buildCommit()),
      'globalThis.__MOLTI_BUILT_AT__': JSON.stringify(new Date().toISOString()),
    },
    routeRules: {
      '/**': { headers: { ...BASE_SECURITY_HEADERS, 'content-security-policy': buildHtmlCsp(workerOrigins()) } },
      '/api/**': { headers: { ...BASE_SECURITY_HEADERS, 'content-security-policy': API_CSP } },
    },
  },
});
