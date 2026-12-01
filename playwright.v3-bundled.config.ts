import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * V3 packs carried inside the app (owner, 1 Dec 2026: "all the models in the app package where possible"), as the desktop
 * installer builds them: VITE_BUNDLED_PACKS names the packs, read from /models/<file>. The dev server stands in for the
 * installer's web view, and VITE_V3_DESKTOP_PACKS_IN_BROWSER lets this desktop browser take the desktop-only packs.
 * BioCLIP 2 is left out here, as its 608 MB image encoder is still pending upload, so the spec also sees a pack that is
 * not carried. The model files are not in git; fetch them first with `node scripts/desktop-packs.mjs` (or the spec skips
 * the byte checks it needs them for).
 *   npx playwright test -c playwright.v3-bundled.config.ts --workers=2
 */
export default defineConfig({
  ...base,
  testIgnore: undefined,
  testMatch: /v3-packs-bundled\.spec\.ts/,
  projects: [{ name: 'desktop', use: { viewport: { width: 1280, height: 800 } } }],
  use: { ...base.use, baseURL: 'http://127.0.0.1:4291' },
  webServer: {
    command: 'npx vite --host 127.0.0.1 --port 4291 --strictPort',
    env: {
      ...process.env,
      VITE_BUNDLED_PACKS: 'rfdetr-nano-fp16,siglip2-base-p16-224-int8,sam21-hiera-tiny',
      VITE_V3_DESKTOP_PACKS_IN_BROWSER: '1',
      // No download address of any kind: whatever works here works from the app's own files.
      VITE_OPTIONAL_MODEL_HOST: '',
      VITE_MODEL_PACK_HOST: '',
      VITE_KESTREL_MODEL_BASE_URL: '',
    },
    url: 'http://127.0.0.1:4291',
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
