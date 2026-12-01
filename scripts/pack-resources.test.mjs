import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PACK_RESOURCE_DIR, excludeResourcePacks, listedPackFiles, noticeFilesFor, readPackNotices, removeResourcePacks, stagePackResources } from './pack-resources.mjs';

const temp = (name) => mkdtempSync(join(tmpdir(), `kestrel-${name}-`));
const entries = [
  { pack: 'a', file: 'a.onnx', bytes: 3 },
  { pack: 'a', file: 'a.onnx_data', bytes: 4 },
  { pack: 'b', file: 'b-list.json', bytes: 2 },
];
// Real repo files, so staging copies real texts.
const notices = { a: ['docs/notices/sam2.txt', 'docs/notices/licences/Apache-2.0.txt'], b: ['docs/notices/bioclip2.txt'] };
const A_NOTICES = ['Apache-2.0.txt', 'THIRD-PARTY-MODELS.md', 'sam2.txt'];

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
    const result = stagePackResources(entries, ['a'], from, to, notices);
    assert.deepEqual(result.staged, ['a.onnx', 'a.onnx_data', 'sam2.txt', 'Apache-2.0.txt', 'THIRD-PARTY-MODELS.md']);
    assert.deepEqual(result.removed.sort(), ['b-list.json', 'stray.onnx']);
    assert.deepEqual(readdirSync(to).sort(), [...A_NOTICES, 'README.md', 'a.onnx', 'a.onnx_data'].sort());
    assert.equal(readFileSync(join(to, 'a.onnx_data'), 'utf8'), 'abcd');
    // Run again (a second build): same result, nothing doubled.
    stagePackResources(entries, ['a'], from, to, notices);
    assert.deepEqual(readdirSync(to).sort(), [...A_NOTICES, 'README.md', 'a.onnx', 'a.onnx_data'].sort());
    // No pack carried: only the README is left.
    stagePackResources(entries, [], from, to, notices);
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
    assert.throws(() => stagePackResources(entries, ['a'], from, to, notices), /a\.onnx_data is not in/);
    writeFileSync(join(from, 'a.onnx_data'), 'too long');
    assert.throws(() => stagePackResources(entries, ['a'], from, to, notices), /is not 4 bytes/);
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

test('each carried pack installs its licence and notice beside its weights, with the licence text in full', () => {
  const from = temp('public-models');
  const to = temp('model-packs');
  try {
    writeFileSync(join(from, 'a.onnx'), 'abc');
    writeFileSync(join(from, 'a.onnx_data'), 'abcd');
    stagePackResources(entries, ['a'], from, to, notices);
    const root = new URL('../', import.meta.url);
    assert.equal(readFileSync(join(to, 'Apache-2.0.txt'), 'utf8'), readFileSync(new URL('docs/notices/licences/Apache-2.0.txt', root), 'utf8'));
    assert.match(readFileSync(join(to, 'Apache-2.0.txt'), 'utf8'), /TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION/);
    // A carried pack with no licence listed stops the build rather than shipping weights without their notice.
    assert.throws(() => stagePackResources(entries, ['a'], from, to, { b: notices.b }), /no licence or notice files/);
    assert.throws(() => stagePackResources(entries, ['a'], from, to, { a: ['docs/notices/missing.txt'] }), /does not exist/);
    // A notice may not take a pack file's name.
    assert.throws(() => noticeFilesFor(['a'], { a: ['docs/notices/sam2.txt'] }, ['sam2.txt']), /Two installer model files/);
  } finally {
    rmSync(from, { recursive: true, force: true });
    rmSync(to, { recursive: true, force: true });
  }
});

test('in the real list every desktop pack has its licence text and notice, and each named file exists', () => {
  const root = new URL('../', import.meta.url);
  const text = (path) => readFileSync(new URL(path, root), 'utf8');
  const list = JSON.parse(text('models/desktop-packs.json'));
  const real = readPackNotices();
  const packs = [...new Set(list.files.map((entry) => entry.pack))];
  const files = noticeFilesFor(packs, real, list.files.map((entry) => entry.file));
  for (const name of ['THIRD-PARTY-MODELS.md', 'Apache-2.0.txt', 'MIT-bioclip.txt', 'NOTICE.md', 'bioclip2.txt', 'sam2.txt', 'siglip2.txt', 'rfdetr.txt']) assert.ok(files.has(name), name);
  // BioCLIP 2 is MIT: the upstream copyright and permission notice must travel with the weights.
  assert.ok(real['bioclip2-image-fp16'].includes('docs/notices/licences/MIT-bioclip.txt'));
  assert.match(text('docs/notices/licences/MIT-bioclip.txt'), /Copyright \(c\) 2023-2024 Imageomics Institute[\s\S]*Permission is hereby granted/);
  for (const pack of ['rfdetr-nano-fp16', 'siglip2-base-p16-224-int8', 'sam21-hiera-tiny']) assert.ok(real[pack].includes('docs/notices/licences/Apache-2.0.txt'), pack);
  // The notices describe what the installer does: no consent-gated download for a pack it carries.
  for (const path of ['docs/notices/bioclip2.txt', 'docs/notices/sam2.txt', 'docs/notices/siglip2.txt', 'docs/notices/rfdetr.txt']) {
    assert.match(text(path).split('\n')[0], /carried by the desktop installer/, path);
    assert.doesNotMatch(text(path), /^InFlight downloads, only after the person agrees/m, path);
  }
});
