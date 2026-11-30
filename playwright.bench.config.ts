import { defineConfig } from '@playwright/test';

// The end-to-end V3 benchmark (scripts/bench-v3-e2e.mjs). Not part of CI: one run on real NEFs takes many minutes.
// The script serves the built app itself and passes its address in BENCH_BASE_URL.
export default defineConfig({
  testDir: './tests/bench',
  testMatch: /.*\.bench\.ts/,
  timeout: 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.BENCH_BASE_URL ?? 'http://127.0.0.1:4180',
    browserName: 'chromium',
    locale: 'en-GB',
    acceptDownloads: true,
    viewport: { width: 1280, height: 740 },
    deviceScaleFactor: Number(process.env.BENCH_DPR ?? 2),
    headless: process.env.BENCH_HEADED ? false : true,
    channel: process.env.BENCH_CHANNEL || undefined,
    launchOptions: process.env.KESTREL_CHROME_PATH ? { executablePath: process.env.KESTREL_CHROME_PATH } : undefined,
  },
});
