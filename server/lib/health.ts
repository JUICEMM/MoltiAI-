import { jsonResponse } from './http';

export interface BuildInfo {
  commit: string | null;
  builtAt: string | null;
}

/** GET /api/v2/health — public. Returns only { ok, commit, builtAt }; never any configuration value. */
export function handleHealth(env: Readonly<Record<string, string | undefined>>, build: BuildInfo): Response {
  const runtimeCommit = env.VERCEL_GIT_COMMIT_SHA?.trim();
  const commit = runtimeCommit && /^[0-9a-f]{7,40}$/i.test(runtimeCommit) ? runtimeCommit : build.commit;
  return jsonResponse(200, { ok: true, commit: commit ?? null, builtAt: build.builtAt ?? null });
}
