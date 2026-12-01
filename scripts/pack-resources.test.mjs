import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PACK_RESOURCE_DIR, excludeResourcePacks, listedPackFiles, removeResourcePacks, stagePackResources } from './pack-resources.mjs';

const temp = (name) => mkdtempSync(join(tmpdir(), `kestrel-${name}-`));
const entries = [
  { pack: 'a', file: 'a.onnx', bytes: 3 },
  { pack: 'a', file: 'a.onnx_data', bytes: 4 },
  { pack: 'b', file: 'b-list.json', bytes: 2 },
];

test('staging places exactly the carried packs beside the README and clears anything older', () => {
  const from = temp('public-models');
  const to = temp('model-packs');
  try {
    writeFileSync(join(from, 'a.onnx'), 'abc');
    writeFileSync(join(from, 'a.onnx_data'), 'abcd');
    writeFileSync(join(from, 'b-list.json'), 'xy');
    writeFileSync(join(to, 'README.md'), 'stays');
    writeFileSync(join(to, 'b-list.json'), 'old build');
    writeFileSync(join(to, 'stray.onnx'), 'old');
    const result = stagePackResources(entries, ['a'], from, to);
    assert.deepEqual(result.staged, ['a.onnx', 'a.onnx_data']);
    assert.deepEqual(result.removed.sort(), ['b-list.json', 'stray.onnx']);
    assert.deepEqual(readdirSync(to).sort(), ['README.md', 'a.onnx', 'a.onnx_data']);
    assert.equal(readFileSync(join(to, 'a.onnx_data'), 'utf8'), 'abcd');
    // Run again (a second build): same result, nothing doubled.
    stagePackResources(entries, ['a'], from, to);
    assert.deepEqual(readdirSync(to).sort(), ['README.md', 'a.onnx', 'a.onnx_data']);
    // No pack carried: only the README is left.
    stagePackResources(entries, [], from, to);
    assert.deepEqual(readdirSync(to), ['README.md']);
  } finally {
    rmSync(from, { recursive: true, force: true });
    rmSync(to, { recursive: true, force: true });
  }
});

test('staging refuses a missing or wrong-sized file rather than shipping a broken pack', () => {
  const from = temp('public-models');
  const to = temp('model-packs');
  try {
    writeFileSync(join(from, 'a.onnx'), 'abc');
    assert.throws(() => stagePackResources(entries, ['a'], from, to), /a\.onnx_data is not in/);
    writeFileSync(join(from, 'a.onnx_data'), 'too long');
    assert.throws(() => stagePackResources(entries, ['a'], from, to), /is not 4 bytes/);
  } finally {
    rmSync(from, { recursive: true, force: true });
    rmSync(to, { recursive: true, force: true });
  }
});

test('the strip step removes every listed pack file from the built models folder and nothing else', () => {
  const dist = temp('dist');
  try {
    mkdirSync(join(dist, 'models'));
    const listed = listedPackFiles();
    for (const file of [...listed, 'clip-vit-b32-vision-uint8.onnx', 'dinov2-small-fp16.onnx']) writeFileSync(join(dist, 'models', file), 'x');
    assert.deepEqual(removeResourcePacks(dist).sort(), [...listed].sort());
    assert.deepEqual(readdirSync(join(dist, 'models')).sort(), ['clip-vit-b32-vision-uint8.onnx', 'dinov2-small-fp16.onnx']);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test('the Vite plugin strips only when the desktop pack step asked for resources; web and phone builds keep their files', () => {
  const dist = temp('dist');
  try {
    mkdirSync(join(dist, 'models'));
    const file = join(dist, 'models', 'rfdetr-nano-fp16.onnx');
    writeFileSync(file, 'x');
    excludeResourcePacks(dist, {}).closeBundle();
    excludeResourcePacks(dist, { VITE_BUNDLED_PACKS: 'rfdetr-nano-fp16' }).closeBundle();
    assert.equal(existsSync(file), true);
    excludeResourcePacks(dist, { VITE_PACKS_IN_RESOURCES: '1' }).closeBundle();
    assert.equal(existsSync(file), false);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test('the app build uses the strip step, and the staging folder is the one the installer maps', () => {
  const vite = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
  assert.match(vite, /excludeResourcePacks\(\)/);
  const tauri = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  assert.equal(tauri.bundle.resources['model-packs/*'], 'models/');
  assert.ok(PACK_RESOURCE_DIR.replace(/\\/g, '/').endsWith('src-tauri/model-packs'));
  // The README keeps the pattern matching on a fresh checkout (Tauri refuses a resources pattern that matches nothing).
  assert.ok(existsSync(join(PACK_RESOURCE_DIR, 'README.md')));
});
