import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addShape, newShareDoc, shareOutputs } from '../../core/shareDoc';
import type { V3Engine, V3ExportProgress, V3ExportRequest, V3Photo, V3SavedFiles, V3TaskRequest } from '../contract';
import { savedZipShareOutputs, shareReceiptKey, startShareSave } from './share/shareSave';
import { zipSaving } from './shareZip';
import { engineSaveKey } from '../../providers/v3Save';

type After = { after(fn: () => void): void };

function install(t: After, key: 'window' | 'document', value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}

/** The desktop app: a fake Tauri bridge that counts its folder questions and keeps written files in memory. */
function desktopApp(t: After, folder: string | null) {
  const commands: string[] = [];
  const files: string[] = [];
  let next = 1;
  const invoke = async (command: string, args: unknown, options?: unknown) => {
    commands.push(command);
    const a = args as Record<string, unknown>;
    switch (command) {
      case 'plugin:dialog|open': return folder;
      case 'plugin:path|join': return (a.paths as string[]).join('/');
      case 'plugin:fs|mkdir': return;
      case 'plugin:fs|open': files.push(String(a.path)); return next++;
      case 'plugin:fs|exists': return files.includes(String(a.path));
      case 'plugin:fs|write_file': files.push(decodeURIComponent((options as { headers: Record<string, string> }).headers.path)); return;
      case 'plugin:fs|write': return new Uint8Array(a.data as Uint8Array).byteLength;
      case 'plugin:fs|close': case 'plugin:resources|close': return;
      default: throw new Error(`unexpected ${command}`);
    }
  };
  install(t, 'window', { __TAURI_INTERNALS__: { invoke, transformCallback: () => 0 } });
  install(t, 'document', { documentElement: {}, createElement: () => { throw new Error('No <a download> in the desktop app.'); } });
  return { commands, files };
}

/** One photo with Your frame only (the engine's own export). */
const photo = { id: 'a', name: 'A.jpg', rating: 0, exif: {}, edit: {} } as unknown as V3Photo;
const doc = newShareDoc();

/** An engine whose export saves one file wherever the request says, as the real one does; startTask runs at once. */
function engineStub() {
  const requests: V3ExportRequest[] = [];
  let finished: Promise<{ failed: { message: string }[]; saved?: V3SavedFiles }> = Promise.resolve({ failed: [] });
  const engine = {
    startTask(request: V3TaskRequest) { finished = request.run(() => {}, new AbortController().signal); return 'j1'; },
    prepareForExport: async () => photo,
    async exportNow(request: V3ExportRequest): Promise<V3ExportProgress> {
      requests.push(request);
      if (!request.saveTo) throw new Error('the Share save must hand the export its place');
      await request.saveTo.save(new Blob(['frame']), 'A-inflight-frame.jpg');
      return { done: 1, total: 1, current: null, failed: [], files: [{ id: 'a', format: 'full', name: 'A-inflight-frame.jpg', width: 1, height: 1, fit: 'whole' } as never], savedTo: request.saveTo.where };
    },
    detailTiles: async () => [],
    cancelDetail() {},
  } as unknown as V3Engine;
  return { engine, requests, result: () => finished };
}

test('on the desktop a Share save asks for one folder, writes there, and reports what was saved and where', async (t) => {
  const app = desktopApp(t, '/Out');
  const stub = engineStub();
  assert.equal(startShareSave(stub.engine, [photo], doc, { file: 'jpeg', quality: 92, overlayCopy: false }), 'j1');
  const result = await stub.result();
  assert.equal(app.commands.filter((c) => c === 'plugin:dialog|open').length, 1, 'one folder question for the whole save');
  assert.equal(stub.requests.length, 1);
  assert.deepEqual(app.files, ['/Out/A-inflight-frame.jpg']);
  assert.equal(app.commands.includes('plugin:fs|mkdir'), false);
  assert.deepEqual(result.failed, []);
  assert.equal(result.saved?.count, 1);
  assert.equal(result.saved?.where, '/Out');
});

test('on the desktop a cancelled folder question makes nothing and reports nothing saved', async (t) => {
  const app = desktopApp(t, null);
  const stub = engineStub();
  startShareSave(stub.engine, [photo], doc, { file: 'jpeg', quality: 92, overlayCopy: false });
  const result = await stub.result();
  assert.equal(app.commands.filter((c) => c === 'plugin:dialog|open').length, 1);
  assert.equal(stub.requests.length, 0, 'no export runs, and none asks again');
  assert.deepEqual(result.failed.map((f) => f.message), ['msgExportCancelled']);
  assert.equal(result.saved, undefined);
  assert.equal(app.files.length, 0);
});

test('with two shapes the drawn one and the frame share the one folder question', async (t) => {
  const app = desktopApp(t, '/Out');
  const stub = engineStub();
  const two = addShape(newShareDoc(), 'a', 'ig45', undefined, true, ['a']);
  startShareSave(stub.engine, [photo], two, { file: 'jpeg', quality: 92, overlayCopy: false });
  await stub.result();
  assert.equal(app.commands.filter((c) => c === 'plugin:dialog|open').length, 1);
  assert.equal(stub.requests.length, 1);
});

test('photos whose files are all Your frame go to the engine as one run, in order, so it can develop them side by side', async (t) => {
  desktopApp(t, '/Out');
  const requests: V3ExportRequest[] = [];
  let finished: Promise<{ failed: { message: string }[]; saved?: V3SavedFiles }> = Promise.resolve({ failed: [] });
  const three = ['a', 'b', 'c'].map((id) => ({ ...photo, id, name: `${id.toUpperCase()}.jpg` }) as V3Photo);
  const engine = {
    startTask(request: V3TaskRequest) { finished = request.run(() => {}, new AbortController().signal); return 'j1'; },
    prepareForExport: async (id: string) => three.find((p) => p.id === id) ?? null,
    async exportNow(request: V3ExportRequest): Promise<V3ExportProgress> {
      requests.push(request);
      const files: NonNullable<V3ExportProgress['files']> = [];
      for (const id of request.photoIds) {
        await request.saveTo!.save(new Blob([id]), `${id}-frame.jpg`);
        files.push({ id, format: 'full', name: `${id}-frame.jpg`, width: 1, height: 1, fit: 'whole' } as never);
      }
      return { done: files.length, total: files.length, current: null, failed: [], files, savedTo: request.saveTo!.where };
    },
    detailTiles: async () => [],
    cancelDetail() {},
  } as unknown as V3Engine;
  startShareSave(engine, three, newShareDoc(), { file: 'jpeg', quality: 92, overlayCopy: false });
  const result = await finished;
  assert.deepEqual(requests.map((r) => r.photoIds), [['a', 'b', 'c']]);
  assert.deepEqual(result.failed, []);
  assert.equal(result.saved?.count, 3);
});

test('camera details: asked for only when on, and the receipt says whether they went in', async (t) => {
  desktopApp(t, '/Out');
  const on = engineStub();
  startShareSave(on.engine, [photo], doc, { file: 'jpeg', quality: 92, overlayCopy: false, cameraDetails: true });
  const withDetails = await on.result() as { notes?: string[] };
  assert.equal(on.requests[0].cameraDetails, true);
  assert.ok(withDetails.notes?.includes('Camera details included in full-size JPEGs: 1. Never where it was taken.'), String(withDetails.notes));
  const off = engineStub();
  startShareSave(off.engine, [photo], doc, { file: 'jpeg', quality: 92, overlayCopy: false });
  const without = await off.result() as { notes?: string[] };
  assert.equal(off.requests[0].cameraDetails, false);
  assert.ok(without.notes?.includes('Camera details not included.'), String(without.notes));
  // A 16-bit TIFF never carries them (JPEG only), so the receipt never claims it does.
  const tiff = engineStub();
  startShareSave(tiff.engine, [photo], doc, { file: 'tiff16', quality: 92, overlayCopy: false, cameraDetails: true });
  assert.ok(((await tiff.result()) as { notes?: string[] }).notes?.includes('Camera details not included.'));
});

test('a failed first ZIP part does not get credit for the successful second format', async () => {
  const two = addShape(newShareDoc(), photo.id, 'ig45', undefined, true, [photo.id]);
  const drawn = shareOutputs(two, [photo.id], false).find(out => out.shape.id === 'ig45')!;
  const full = shareOutputs(two, [photo.id], false).find(out => out.shape.id === 'frame')!;
  assert.equal(shareReceiptKey(two, full), engineSaveKey(photo.id, 'full'));
  let parts = 0;
  const zip = zipSaving({
    where: null,
    async save() { if (++parts === 1) throw new Error('disk full'); },
  }, 'share.zip', { partBytes: 5, archive: async () => new Blob(['zip']) });
  // Queue order may differ from the order of engine/drawn results used by the final receipt.
  await zip.save(new Blob(['four']), 'same.jpg', shareReceiptKey(two, full));
  await zip.save(new Blob(['four']), 'same.jpg', shareReceiptKey(two, drawn));
  const result = await zip.close();
  assert.equal(result.written, 1);
  assert.deepEqual(savedZipShareOutputs(two, [full, drawn], result.writtenKeys), [drawn]);
  assert.deepEqual(savedZipShareOutputs(two, [drawn, full], result.writtenKeys), [drawn]);
});
