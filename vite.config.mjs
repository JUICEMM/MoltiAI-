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

export default defineConfig({
  plugins: [nitro(), ...workflow()],
  nitro: {
    serverDir: './server',
    replace: {
      'globalThis.__MOLTI_BUILD_COMMIT__': JSON.stringify(buildCommit()),
      'globalThis.__MOLTI_BUILT_AT__': JSON.stringify(new Date().toISOString()),
    },
    routeRules: {
      '/**': { headers: { ...BASE_SECURITY_HEADERS, 'content-security-policy': buildHtmlCsp() } },
      '/api/**': { headers: { ...BASE_SECURITY_HEADERS, 'content-security-policy': API_CSP } },
    },
  },
});
