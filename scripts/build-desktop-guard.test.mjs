import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertReleaseBuildArgs, assertChildSucceeded, assertLocalBetaServices, assertReleaseOnlineSettings, assertSiteOriginAllowed, RELEASE_ONLINE_SETTINGS, RELEASE_MODEL_SOURCE, releaseModelSource, DESKTOP_PACK_UPSTREAM, desktopPackUpstream } from './build-desktop-guard.mjs';

test('normal release arguments are accepted', () => {
  assert.doesNotThrow(() => assertReleaseBuildArgs([]));
  assert.doesNotThrow(() => assertReleaseBuildArgs(['--target', 'x86_64-pc-windows-msvc', '--bundles', 'nsis']));
});
test('debug and custom profile builds fail closed', () => {
  for (const args of [['--debug'], ['-d'], ['--debug=true'], ['--profile', 'dev'], ['--profile=custom']]) {
    assert.throws(() => assertReleaseBuildArgs(args), /release|profiles/);
  }
});
test('child success requires clean zero exit', () => {
  assert.doesNotThrow(() => assertChildSucceeded({status:0,signal:null,error:undefined}, 'build'));
  for (const result of [{status:1}, {status:null}, {status:null,signal:'SIGTERM'}, {status:null,error:new Error('ENOENT')}]) {
    assert.throws(() => assertChildSucceeded(result, 'build'), /build/);
  }
});

test('a release build needs every sign-in and licence setting, and names what is missing', () => {
  const full = Object.fromEntries(RELEASE_ONLINE_SETTINGS.map((name) => [name, 'value']));
  assert.doesNotThrow(() => assertReleaseOnlineSettings(full));
  assert.throws(() => assertReleaseOnlineSettings({ ...full, VITE_KESTREL_CONTROL_PLANE_URL: ' ' }), /VITE_KESTREL_CONTROL_PLANE_URL/);
  assert.throws(() => assertReleaseOnlineSettings({}), /VITE_FIREBASE_API_KEY.*VITE_KESTREL_GRANT_KEYS/);
});

test('release builds get the models bucket and pinned manifest key unless set already', () => {
  assert.deepEqual(releaseModelSource({}), RELEASE_MODEL_SOURCE);
  assert.deepEqual(releaseModelSource({ VITE_KESTREL_MODEL_BASE_URL: ' ' }), RELEASE_MODEL_SOURCE);
  assert.equal(releaseModelSource({ VITE_KESTREL_MODEL_KEYS: 'other=x' }).VITE_KESTREL_MODEL_KEYS, 'other=x');
  // The same values as the Terraform default key, the V2Proto image and .env.example.
  const key = RELEASE_MODEL_SOURCE.VITE_KESTREL_MODEL_KEYS;
  assert.ok(readFileSync(new URL('../infra/gcp/variables.tf', import.meta.url), 'utf8').includes(`default     = "${key}"`));
  const docker = readFileSync(new URL('../services/v2proto/Dockerfile', import.meta.url), 'utf8');
  for (const [name, value] of Object.entries(RELEASE_MODEL_SOURCE)) assert.ok(docker.includes(`ARG ${name}=${value}`), name);
});

test('missing cloud drive ids are listed as a note, never a refusal', async () => {
  const { missingDriveSettings } = await import('./build-desktop-guard.mjs');
  assert.deepEqual(missingDriveSettings({ VITE_DROPBOX_APP_KEY: 'abc', VITE_ONEDRIVE_CLIENT_ID: ' ' }),
    ['VITE_DROPBOX_PHOTOS_APP_KEY', 'VITE_GOOGLE_DRIVE_CLIENT_ID', 'VITE_GOOGLE_DRIVE_CLIENT_SECRET', 'VITE_GOOGLE_DRIVE_WEB_CLIENT_ID',
      'VITE_GOOGLE_PICKER_API_KEY', 'VITE_GOOGLE_CLOUD_PROJECT_NUMBER', 'VITE_ONEDRIVE_CLIENT_ID']);
});

test('a release build refuses a site address other than the public origin, and says what to set', () => {
  assert.doesNotThrow(() => assertSiteOriginAllowed({ VITE_KESTREL_SITE_URL: 'https://inflight.studio/' }, 'https://inflight.studio'));
  assert.throws(() => assertSiteOriginAllowed({ VITE_KESTREL_SITE_URL: 'https://kestrel-hosting-kestrel.web.app' }, 'https://inflight.studio'), /VITE_KESTREL_SITE_URL=https:\/\/inflight\.studio/);
  assert.throws(() => assertSiteOriginAllowed({ VITE_KESTREL_SITE_URL: 'nonsense' }, 'https://inflight.studio'), /Not allowed/);
});

test('V3 pack upstream addresses are pinned revisions whose SHA-256 matches src/core/optionalModels.ts', () => {
  const pins = readFileSync(new URL('../src/core/optionalModels.ts', import.meta.url), 'utf8');
  for (const [name, { url, sha256 }] of Object.entries(DESKTOP_PACK_UPSTREAM)) {
    assert.match(url, /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\//, `${name} must name an exact revision`);
    const prefix = name.replace(/^VITE_/, '').replace(/_URL$/, '');
    const pinned = new RegExp(`pinned\\('${prefix}', '[^']+', '([0-9a-f]{64})'`).exec(pins);
    assert.ok(pinned, `${name}: no pinned('${prefix}', ...) in src/core/optionalModels.ts`);
    assert.equal(sha256, pinned[1], `${name}: SHA-256 differs from the pin`);
  }
});
test('desktopPackUpstream keeps a configured address and fills the rest', () => {
  const out = desktopPackUpstream({ VITE_SIGLIP2_MODEL_URL: 'https://example.test/x.onnx', VITE_SAM21_DECODER_URL: ' ' });
  assert.equal(out.VITE_SIGLIP2_MODEL_URL, 'https://example.test/x.onnx');
  assert.equal(out.VITE_SAM21_DECODER_URL, DESKTOP_PACK_UPSTREAM.VITE_SAM21_DECODER_URL.url);
});

const beta = {
  KESTREL_BETA_SERVICES: '1',
  VITE_FIREBASE_API_KEY: 'public-test-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'auth.example.test',
  VITE_FIREBASE_PROJECT_ID: 'local-staging-test',
  VITE_FIREBASE_APP_ID: 'public-app-id',
  VITE_KESTREL_CONTROL_PLANE_URL: 'https://control.example.test',
  VITE_KESTREL_GRANT_KEYS: 'public-verification-key',
  VITE_INFLIGHT_PROCESSING_URL: 'https://processing.example.test/v1',
};

test('connected beta preflight is opt-in and works independently of release provenance', () => {
  assert.doesNotThrow(() => assertLocalBetaServices({}));
  assert.doesNotThrow(() => assertLocalBetaServices({ ...beta, KESTREL_RELEASE: '0' }));
});

test('connected beta build refuses missing Firebase app details and a missing processing address', () => {
  assert.throws(() => assertLocalBetaServices({ ...beta, VITE_FIREBASE_APP_ID: '', VITE_INFLIGHT_PROCESSING_URL: ' ' }),
    /Missing public settings: VITE_FIREBASE_APP_ID, VITE_INFLIGHT_PROCESSING_URL/);
});

test('connected beta build refuses unsafe service addresses and never prints their values', () => {
  for (const address of ['http://processing.example.test', 'https://alice:secret@example.test', 'https://processing.example.test/?ticket=secret', 'https://processing.example.test/#secret', 'not a URL']) {
    assert.throws(() => assertLocalBetaServices({ ...beta, VITE_INFLIGHT_PROCESSING_URL: address }), (error) => {
      assert.match(error.message, /VITE_INFLIGHT_PROCESSING_URL must be an HTTPS address/);
      assert.ok(!error.message.includes(address));
      return true;
    });
  }
});

test('connected beta build rejects secrets that would be compiled into the browser code', () => {
  assert.throws(() => assertLocalBetaServices({ ...beta, VITE_GOOGLE_SIGNIN_CLIENT_SECRET: 'sample-value-not-for-the-log', VITE_UNUSED_SESSION_TOKEN: 'unpublished' }), (error) => {
    assert.match(error.message, /VITE_GOOGLE_SIGNIN_CLIENT_SECRET, VITE_UNUSED_SESSION_TOKEN/);
    assert.doesNotMatch(error.message, /sample-value-not-for-the-log|unpublished/);
    return true;
  });
});
