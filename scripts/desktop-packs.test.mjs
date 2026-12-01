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
