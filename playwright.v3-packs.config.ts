import { defineConfig } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import base from './playwright.config';

/** A local BioCLIP 2 re-export (scripts/v3/fetch-v3-packs.ts --bioclip2-from): repin the pack to it for this server only. */
const ROLE_ENV: Record<string, string> = { model: 'MODEL', labels: 'LABELS', mammals: 'MAMMALS', reptiles: 'REPTILES', amphibians: 'AMPHIBIANS', odonata: 'ODONATA', lepidoptera: 'LEPIDOPTERA' };
const localBioclip2: Record<string, string> = {};
if (existsSync('public/models/bioclip2-local.json')) {
  const { files } = JSON.parse(readFileSync('public/models/bioclip2-local.json', 'utf8')) as { files: Record<string, { sha256: string; bytes: number }> };
  for (const [role, file] of Object.entries(files)) {
    localBioclip2[`VITE_BIOCLIP2_${ROLE_ENV[role]}_SHA256`] = file.sha256;
    localBioclip2[`VITE_BIOCLIP2_${ROLE_ENV[role]}_BYTES`] = String(file.bytes);
  }
}

/**
 * The real V3 model packs in Chromium (tests/v3-models-real.spec.ts, and the animal eyes pack: tests/v3-eye-model-real.spec.ts): opt-in, never part of CI, because the weights are
 * not in git. Fetch them first (`node --import tsx scripts/v3/fetch-v3-packs.ts`), then
 * `npx playwright test -c playwright.v3-packs.config.ts`, or run `node scripts/v3/measure-packs.mjs`, which does both.
 * The dev server offers the packs from public/models/ (VITE_OPTIONAL_MODEL_HOST) and lets this desktop browser take the
 * desktop-only packs (VITE_V3_DESKTOP_PACKS_IN_BROWSER), so the app's own download, checks and runners are what runs.
 */
export default defineConfig({
  ...base,
  testIgnore: undefined,
  testMatch: /v3-(models|eye-model)-real\.spec\.ts/,
  timeout: 20 * 60_000,
  workers: 1,
  projects: [{ name: 'desktop', use: { viewport: { width: 1280, height: 800 } } }],
  use: { ...base.use, baseURL: 'http://127.0.0.1:4276' },
  webServer: {
    command: 'npx vite --host 127.0.0.1 --port 4276 --strictPort',
    env: { ...process.env, VITE_OPTIONAL_MODEL_HOST: '/models/', VITE_V3_DESKTOP_PACKS_IN_BROWSER: '1', ...localBioclip2 },
    url: 'http://127.0.0.1:4276',
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
