import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { V2_ENTRY, V3_ENTRY, appEntryScript, withEntryScript } from './appEntry';

const page = (name: string) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');

test('every build opens InFlight V3 unless a test build asks for V2', () => {
  assert.equal(appEntryScript({}), V3_ENTRY);
  assert.equal(appEntryScript({ KESTREL_V2_ROOT: '0' }), V3_ENTRY);
  assert.equal(appEntryScript({ KESTREL_V2_ROOT: 'true' }), V3_ENTRY, 'only exactly 1 asks for V2');
  assert.equal(appEntryScript({ KESTREL_V2_ROOT: '1' }), V2_ENTRY);
});

test('a release or desktop build refuses V2 at the root', () => {
  assert.throws(() => appEntryScript({ KESTREL_V2_ROOT: '1', KESTREL_RELEASE: '1' }), /V2 test builds only/);
  assert.throws(() => appEntryScript({ KESTREL_V2_ROOT: '1', KESTREL_DESKTOP_BUILD: '1' }), /V2 test builds only/);
  assert.throws(() => appEntryScript({ KESTREL_V2_ROOT: '1', TAURI_ENV_PLATFORM: 'windows' }), /V2 test builds only/);
  assert.equal(appEntryScript({ KESTREL_RELEASE: '1', TAURI_ENV_PLATFORM: 'android' }), V3_ENTRY);
});

test('index.html and v3.html both open V3, and no shipped page imports V2', () => {
  for (const name of ['index.html', 'v3.html']) {
    const html = page(name);
    assert.match(html, new RegExp(`<script type="module" src="${V3_ENTRY}"></script>`), name);
    assert.doesNotMatch(html, /src\/main\.tsx|src\/v2/, name);
    // No inline styles in the page at all. Without the style-src opt-out below, Tauri adds a hash or nonce to style-src
    // in a release build, and the browser then ignores 'unsafe-inline': a style="…" attribute (and any inline style
    // without that hash) is refused. The page's own look lives in v3.css instead.
    assert.doesNotMatch(html, /\sstyle="|<style[\s>]/, name);
  }
  const v3Main = readFileSync(new URL('../v3/main.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(v3Main, /workflowPreview|leaveV3Preview|Back to InFlight V2/);
});

test('only V3\'s script tag is swapped, and a page without it stops the build', () => {
  const html = page('index.html');
  assert.equal(withEntryScript(html, V3_ENTRY), html);
  const v2 = withEntryScript(html, V2_ENTRY);
  assert.match(v2, /src="\/src\/main\.tsx"/);
  assert.doesNotMatch(v2, /src\/v3\/main\.tsx/);
  assert.throws(() => withEntryScript('<html></html>', V2_ENTRY), /cannot be set/);
});

// A string check of the configuration only. Whether the installed desktop app draws V3 under it is not proved here
// (tests/v3-desktop-csp.spec.ts emulates the policy in Chromium; the release desktop build is the real check).
test('the desktop app\'s CSP: no IPv6 loopback source, and Tauri adds no style nonce that would void unsafe-inline', () => {
  const tauri = JSON.parse(page('src-tauri/tauri.conf.json')) as { app: { security: Record<string, unknown> } };
  const security = tauri.app.security;
  for (const key of ['csp', 'devCsp']) {
    const csp = String(security[key]);
    assert.doesNotMatch(csp, /\[::1\]/, key);
    assert.match(csp, /style-src 'self' 'unsafe-inline'(;|$)/, key);
    assert.doesNotMatch(csp, /'nonce-|'sha256-/, `${key}: Tauri adds those itself, for scripts only`);
  }
  assert.deepEqual(security.dangerousDisableAssetCspModification, ['style-src']);
});
