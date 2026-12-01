import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DESKTOP_PACK_UPSTREAM } from './build-desktop-guard.mjs';
import { DEFAULT_HOST } from './fetch-bundled-models.mjs';
import { desktopPackEnv, githubEnvLines } from './desktop-packs.mjs';

test('the pack settings list the carried packs, the checksum host and every pinned upstream address', () => {
  const env = desktopPackEnv(['rfdetr-nano-fp16']);
  assert.equal(env.VITE_BUNDLED_PACKS, 'rfdetr-nano-fp16');
  assert.equal(env.VITE_MODEL_PACK_HOST, DEFAULT_HOST);
  for (const [name, { url }] of Object.entries(DESKTOP_PACK_UPSTREAM)) assert.equal(env[name], url);
  assert.equal(desktopPackEnv([]).VITE_BUNDLED_PACKS, '');
});

test('a configured host or address wins', () => {
  const env = desktopPackEnv([], { VITE_MODEL_PACK_HOST: 'https://mirror.test/packs', VITE_SIGLIP2_MODEL_URL: 'https://mirror.test/s.onnx' });
  assert.equal(env.VITE_MODEL_PACK_HOST, 'https://mirror.test/packs');
  assert.equal(env.VITE_SIGLIP2_MODEL_URL, 'https://mirror.test/s.onnx');
});

test('GITHUB_ENV lines are one per setting and a line break is refused', () => {
  assert.equal(githubEnvLines({ A: '1', B: 'x,y' }), 'A=1\nB=x,y\n');
  assert.throws(() => githubEnvLines({ A: 'x\nEVIL=1' }), /line break/);
});

test('CI desktop builds run the same pack step as a local build', () => {
  for (const workflow of ['desktop.yml', 'release.yml']) {
    const text = readFileSync(new URL(`../.github/workflows/${workflow}`, import.meta.url), 'utf8');
    const packs = text.indexOf('node scripts/desktop-packs.mjs --github-env');
    assert.ok(packs > 0, `${workflow} runs scripts/desktop-packs.mjs`);
    const build = workflow === 'release.yml' ? text.indexOf('tauri-apps/tauri-action') : text.indexOf('npx tauri build');
    assert.ok(build > packs, `${workflow}: the packs step comes before the app build`);
  }
});

test('a missing pending file only leaves its pack a download; any other missing file is required', async () => {
  const { missingPackFiles } = await import('./desktop-packs.mjs');
  const entries = [{ pack: 'a', file: 'a.onnx' }, { pack: 'b', file: 'b.onnx', pending: true }, { pack: 'c', file: 'c.onnx' }];
  const missing = missingPackFiles(entries, new Set(['c.onnx']));
  assert.deepEqual(missing.required.map((e) => e.file), ['a.onnx']);
  assert.deepEqual(missing.pending.map((e) => e.file), ['b.onnx']);
  assert.deepEqual(missingPackFiles(entries, new Set(['a.onnx', 'c.onnx'])).required, []);
});

test('release CI stops on a missing pack file; the PR desktop build does not', () => {
  assert.match(readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8'), /desktop-packs\.mjs --github-env --strict/);
  assert.doesNotMatch(readFileSync(new URL('../.github/workflows/desktop.yml', import.meta.url), 'utf8'), /--strict/);
});
