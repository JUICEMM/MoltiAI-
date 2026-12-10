import { defineHandler } from 'nitro/h3';
import { handleHealth } from '../../lib/health';

// Replaced at build time by Nitro `replace` (see vite.config.mjs); undefined when running unbundled.
declare global {
  var __MOLTI_BUILD_COMMIT__: string | null | undefined;
  var __MOLTI_BUILT_AT__: string | null | undefined;
}

export default defineHandler(() =>
  handleHealth(process.env, {
    commit: globalThis.__MOLTI_BUILD_COMMIT__ ?? null,
    builtAt: globalThis.__MOLTI_BUILT_AT__ ?? null,
  }),
);
