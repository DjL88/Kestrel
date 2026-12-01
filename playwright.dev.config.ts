import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * Specs that import source modules by URL (`/src/...`, files named verified-asset-*, v2-dev-* or v3-dev-*) need Vite's dev server; the default config serves the built preview.
 * Run with `npm run test:e2e:dev`. Same projects, locale and timeouts as the default config.
 */
export default defineConfig({
  ...base,
  testIgnore: undefined,
  testMatch: /(verified-asset-.*|v2-dev-.*|v3-dev-.*)\.spec\.ts/,
  use: { ...base.use, baseURL: 'http://127.0.0.1:4275' },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4275 --strictPort',
    // These specs were written for V2 at / (verified-asset-*, v2-dev-*). InFlight is V3 only, so the dev server opens V2
    // there only for them (KESTREL_V2_ROOT=1, src/core/appEntry.ts).
    env: { ...process.env, KESTREL_V2_ROOT: '1' } as Record<string, string>,
    url: 'http://127.0.0.1:4275',
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
