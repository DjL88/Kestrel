import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { PACK_RESOURCE_FOLDER, isPlainPackFileName, readPackResource, type PackResourceFs } from './packResources';

const root = join(import.meta.dirname, '..', '..');
const RESOURCE = 99;

function fakeFs(files: Record<string, Uint8Array>, calls: { path: string; baseDir: number }[]): () => Promise<PackResourceFs> {
  return async () => ({
    BaseDirectory: { Resource: RESOURCE },
    readFile: async (path, options) => {
      calls.push({ path, baseDir: options.baseDir });
      const bytes = files[path];
      if (!bytes) throw new Error('No such file or directory (os error 2)');
      return bytes;
    },
  });
}

test('a pack file is read from models/ under the installer resources folder', async () => {
  const calls: { path: string; baseDir: number }[] = [];
  const bytes = new Uint8Array([1, 2, 3]);
  const read = await readPackResource('sam21-hiera-tiny-encoder-int8.onnx_data', fakeFs({ 'models/sam21-hiera-tiny-encoder-int8.onnx_data': bytes }, calls));
  assert.deepEqual(read, bytes);
  assert.deepEqual(calls, [{ path: 'models/sam21-hiera-tiny-encoder-int8.onnx_data', baseDir: RESOURCE }]);
});

test('a missing file is an error, not empty bytes', async () => {
  await assert.rejects(readPackResource('bioclip2-image-fp16.onnx', fakeFs({}, [])), /os error 2/);
});

test('only a plain file name is read, so a read never leaves the models folder', async () => {
  const calls: { path: string; baseDir: number }[] = [];
  for (const bad of ['../secrets.txt', 'a/b.onnx', 'a\\b.onnx', '..', '', '.hidden', 'C:x.onnx']) {
    assert.equal(isPlainPackFileName(bad), false, bad);
    await assert.rejects(readPackResource(bad, fakeFs({}, calls)), /not a model file name/);
  }
  assert.deepEqual(calls, []);
  for (const entry of JSON.parse(readFileSync(join(root, 'models', 'desktop-packs.json'), 'utf8')).files as { file: string }[]) {
    assert.ok(isPlainPackFileName(entry.file), entry.file);
  }
});

test('the installer maps the staged packs to the folder this reads, and the app may only read it', () => {
  const tauri = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8')) as { bundle: { resources: Record<string, string> } };
  assert.equal(tauri.bundle.resources['model-packs/*'], `${PACK_RESOURCE_FOLDER}/`);
  const desktop = JSON.parse(readFileSync(join(root, 'src-tauri', 'capabilities', 'desktop.json'), 'utf8')) as { permissions: (string | { identifier: string; allow?: { path: string }[] })[] };
  const scoped = desktop.permissions.filter((p): p is { identifier: string; allow: { path: string }[] } => typeof p === 'object' && Boolean(p.allow?.some((a) => a.path?.startsWith('$RESOURCE'))));
  assert.deepEqual(scoped.map((p) => p.identifier), ['fs:allow-read-file'], 'the resources folder is read-only: no write, remove or global fs:scope');
  assert.deepEqual(scoped[0].allow, [{ path: `$RESOURCE/${PACK_RESOURCE_FOLDER}/*` }]);
  // Phones and tablets keep their packs as before: their configs carry no desktop resources.
  for (const mobile of ['tauri.android.conf.json', 'tauri.ios.conf.json']) {
    const conf = JSON.parse(readFileSync(join(root, 'src-tauri', mobile), 'utf8')) as { bundle?: { resources?: unknown } };
    assert.deepEqual(conf.bundle?.resources, [], mobile);
  }
});
