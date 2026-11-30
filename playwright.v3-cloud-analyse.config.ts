import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * Cloud analysis with the real models (tests/v3-cloud-analyse-real.spec.ts): opt-in, never part of CI, because the
 * weights are not in git. The dev server offers SigLIP 2 and RF-DETR from public/models/ (VITE_OPTIONAL_MODEL_HOST) for
 * the device pass; the spec runs the processing service on this computer for the cloud pass.
 *   INFLIGHT_MODELS_DIR=<models> KESTREL_V3_PHOTOS=<photos> npx playwright test -c playwright.v3-cloud-analyse.config.ts
 */
export default defineConfig({
  ...base,
  testIgnore: undefined,
  testMatch: /v3-cloud-analyse-real\.spec\.ts/,
  timeout: 60 * 60_000,
  workers: 1,
  projects: [{ name: 'desktop', use: { viewport: { width: 1280, height: 800 } } }],
  use: { ...base.use, baseURL: 'http://127.0.0.1:4277' },
  webServer: {
    command: 'npx vite --host 127.0.0.1 --port 4277 --strictPort',
    env: { ...process.env, VITE_OPTIONAL_MODEL_HOST: '/models/' },
    url: 'http://127.0.0.1:4277',
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
