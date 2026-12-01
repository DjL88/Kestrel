import { defineConfig } from '@playwright/test';

/** V2's browser specs: they open V2 at /, which only a V2 test build serves (KESTREL_V2_ROOT=1, src/core/appEntry.ts). */
export const V2_SPECS = /(^|[\\/])(v2-(?!dev-)[^\\/]*|perf-[^\\/]*)\.spec\.ts$/;

export default defineConfig({
  testDir: './tests',
  // These specs import source modules by URL (`/src/...`), which only the Vite dev server serves, not the built preview
  // used here. They run against the dev server instead: `npm run test:e2e:dev` (playwright.dev.config.ts).
  testIgnore: [
    /(verified-asset-.*|v2-dev-.*|v3-dev-.*)\.spec\.ts/,
    // InFlight is V3 only, so this build opens V3 at /. V2's specs open V2 there: they run against a V2 test build with
    // their own config (npm run test:e2e:v2, playwright.v2.config.ts), not here and not in CI.
    V2_SPECS,
    // The real model packs are not in git; that spec has its own config (playwright.v3-packs.config.ts).
    /v3-models-real\.spec\.ts/,
    // Packs carried inside the app need their own build settings (playwright.v3-bundled.config.ts).
    /v3-packs-bundled\.spec\.ts/,
    // The golden-path scorecard (npm run golden-path) runs its own checks; they stay out of the required CI job.
    ...(process.env.KESTREL_GOLDEN_PATH ? [] : [/golden-path\.spec\.ts/]),
  ],
  // Many steps wait up to 60s for on-device model work (subject finder, species, auto-cull). Playwright's 30s default
  // cut those waits short whenever several browsers ran at once, so tests failed on load rather than on behaviour.
  timeout: 90_000,
  // GitHub's runners for a private repository have 2 cores, not 4. With two browsers at once, an import or a re-render
  // can take longer than Playwright's 5s default to show, so a correct page failed on time. CI waits up to 15s.
  expect: { timeout: process.env.CI ? 15_000 : 5_000 },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    // Tests read British English. A device in another language is offered it at first run (tests/language.spec.ts).
    locale: 'en-GB',
    launchOptions: process.env.KESTREL_CHROME_PATH ? { executablePath: process.env.KESTREL_CHROME_PATH } : undefined,
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  webServer: {
    // The species model is a stand-in for tests (see tools/species/make_stand_in.py), served by the test itself.
    command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    env: {
      ...process.env,
      VITE_SHOW_ONLINE_HELPER: 'true',
      // Licence-red models are off by default in real builds (src/core/featureSwitches.ts); the model specs need them on.
      VITE_KESTREL_TEST_RED_MODELS_ON: '1',
      // The subject mask network is RED and not in the repository: tests use a deterministic stand-in (src/core/subjectStandIn.ts).
      VITE_SUBJECT_MASK_STAND_IN: 'true',
      VITE_SPECIES_MODEL_URL: '/stand-in-species.onnx',
      // The category gate's stand-in always "sees" a bird (tools/subject-router/make_stand_in_gate.py).
      VITE_GATE_MODEL_URL: '/stand-in-gate.onnx',
      VITE_GATE_MODEL_SHA256: '82f2f91400444fcc7889edcbd359d5d39aed0eb0698b643a679c2b74a9e5ae73',
      VITE_GATE_MODEL_BYTES: '2303',
      VITE_SPECIES_MODEL_SHA256: '891885c192315b5925054678799193f1ef03bce4f5c0de520cc6c8b7a1637a7e',
      VITE_SPECIES_MODEL_BYTES: '2278',
      // A stand-in Dropbox registration: tests/v3-cloud-sources.spec.ts answers its sign-in and API calls itself.
      VITE_DROPBOX_PHOTOS_APP_KEY: 'test-dropbox-photos-app',
      // The Styles Library's address: tests/v3-styles-areas.spec.ts answers it itself (nothing leaves the machine).
      VITE_KESTREL_STYLE_LIBRARY_URL: process.env.VITE_KESTREL_STYLE_LIBRARY_URL ?? 'http://127.0.0.1:4173/test-style-library',
      // Stand-in Google Drive settings: tests/v3-google-drive.spec.ts answers Google's sign-in, Picker and Drive API itself.
      VITE_GOOGLE_DRIVE_WEB_CLIENT_ID: 'test-google-web-client.apps.googleusercontent.com',
      VITE_GOOGLE_PICKER_API_KEY: 'test-picker-key',
      VITE_GOOGLE_CLOUD_PROJECT_NUMBER: '1234567890',
    },
    url: 'http://127.0.0.1:4173',
    // The command builds the app first. That alone takes 40-60s on the Windows laptop, so 60s (the default) is not enough.
    timeout: 180_000,
    // Locally, reuse a server that is already up (the golden-path scorecard starts one once and runs many specs).
    reuseExistingServer: !process.env.CI,
  },
});
