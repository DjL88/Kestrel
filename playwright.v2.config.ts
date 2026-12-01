import { defineConfig } from '@playwright/test';
import base, { V2_SPECS } from './playwright.config';

/**
 * InFlight V2's browser specs. InFlight is V3 only, so the app opens V3 at / and V2 is not in it; V2's source and specs
 * stay in the repository for now. This config builds a V2 test build (KESTREL_V2_ROOT=1: index.html opens V2, which a
 * release or desktop build refuses, src/core/appEntry.ts) into out/v2-root and serves it on its own port.
 * Run with `npm run test:e2e:v2`. Not part of CI. Same projects, locale and timeouts as the default config.
 */
const port = 4176;
export default defineConfig({
  ...base,
  testIgnore: undefined,
  testMatch: V2_SPECS,
  use: { ...base.use, baseURL: `http://127.0.0.1:${port}` },
  webServer: {
    ...(base.webServer as object),
    command: `npm run build -- --outDir out/v2-root && npx vite preview --outDir out/v2-root --host 127.0.0.1 --port ${port} --strictPort`,
    env: { ...((base.webServer as { env?: Record<string, string> }).env ?? {}), KESTREL_V2_ROOT: '1' },
    url: `http://127.0.0.1:${port}`,
  },
});
