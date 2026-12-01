import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readList, removeRetired, sourceOf, uploadCommands, DEFAULT_HOST, RETIRED } from './fetch-bundled-models.mjs';

const entry = { file: 'dinov2-small-fp16.onnx', sha256: 'a'.repeat(64), bytes: 10 };

test('the committed list is valid, names every large file once, and ships nothing retired', () => {
  const entries = readList(readFileSync(new URL('../models/bundled-models.json', import.meta.url), 'utf8'));
  assert.equal(new Set(entries.map((e) => e.file)).size, entries.length);
  for (const file of RETIRED) assert.ok(!entries.some((e) => e.file === file), `${file} is retired (V3 never runs it) and must not be bundled`);
  const packs = readList(readFileSync(new URL('../models/desktop-packs.json', import.meta.url), 'utf8'));
  for (const file of RETIRED) assert.ok(!packs.some((e) => e.file === file), `${file} is retired and must not be a desktop pack`);
});

test('retired files left in public/models from an earlier build are removed, so a local build cannot ship them', () => {
  const folder = mkdtempSync(join(tmpdir(), 'kestrel-retired-'));
  try {
    for (const file of [...RETIRED, 'keep.onnx']) writeFileSync(join(folder, file), 'x');
    assert.deepEqual(removeRetired(folder), RETIRED);
    assert.deepEqual(readdirSync(folder), ['keep.onnx']);
    assert.deepEqual(removeRetired(folder), []);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('a file is fetched by its checksum, so a host can never serve a different version under the same address', () => {
  assert.equal(sourceOf(`${DEFAULT_HOST}/`, entry), `${DEFAULT_HOST}/${'a'.repeat(64)}/dinov2-small-fp16.onnx`);
});

test('bad entries are refused before anything is downloaded', () => {
  assert.throws(() => readList(JSON.stringify({ files: [{ ...entry, file: '../x' }] })), /bad file name/);
  assert.throws(() => readList(JSON.stringify({ files: [{ ...entry, sha256: 'xyz' }] })), /bad SHA-256/);
  assert.throws(() => readList(JSON.stringify({ files: [{ ...entry, bytes: 0 }] })), /bad size/);
});

test('upload commands never overwrite and mark the files immutable', () => {
  const [command] = uploadCommands([entry]);
  assert.match(command, /cp -n public\/models\/dinov2-small-fp16\.onnx gs:\/\/kestrel-hosting-kestrel-models\/bundled\/a{64}\/dinov2-small-fp16\.onnx/);
  assert.match(command, /immutable/);
});

test('the desktop pack list is valid, and a pack is bundled only when every one of its files is in place', async () => {
  const { completePacks } = await import('./fetch-bundled-models.mjs');
  const packs = readList(readFileSync(new URL('../models/desktop-packs.json', import.meta.url), 'utf8'));
  assert.ok(packs.every((e) => typeof e.pack === 'string'));
  // A two-file pack is bundled only when both halves are in place.
  const twoFiles = [{ pack: 'p', file: 'a.onnx' }, { pack: 'p', file: 'b.onnx' }, { pack: 'q', file: 'c.onnx' }];
  assert.deepEqual(completePacks(twoFiles, new Set(['a.onnx', 'c.onnx'])), ['q'], 'a pack with a missing half is left out');
  const bundled = completePacks(packs, new Set(packs.map((e) => e.file)));
  assert.ok(!bundled.includes('efficientsam-ti-fp16') && !bundled.includes('birefnet-lite-w16'), 'RED packs are not in the default installer');
  assert.ok(!bundled.includes('nafnet-sidd-w32-w16'), 'NAFNet learned denoise is off by default and out of the installer (owner, 29 Nov 2026)');
});

test('the desktop pack pins match the app\'s own pins', async () => {
  const source = readFileSync(new URL('../src/core/optionalModels.ts', import.meta.url), 'utf8');
  for (const entry of readList(readFileSync(new URL('../models/desktop-packs.json', import.meta.url), 'utf8'))) {
    assert.ok(source.includes(`'${entry.file}', '${entry.sha256}', ${entry.bytes}`), `${entry.file} pin differs from src/core/optionalModels.ts`);
  }
});
