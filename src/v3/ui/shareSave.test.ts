import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addShape, newShareDoc } from '../../core/shareDoc';
import type { V3Engine, V3ExportRequest, V3Photo } from '../contract';
import { saveShapes } from './share/shareSave';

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
  const handles = new Map<number, string>();
  let next = 1;
  const invoke = async (command: string, args: unknown) => {
    commands.push(command);
    const a = args as Record<string, unknown>;
    switch (command) {
      case 'plugin:dialog|open': return folder;
      case 'plugin:path|join': return (a.paths as string[]).join('/');
      case 'plugin:fs|mkdir': return;
      case 'plugin:fs|open': files.push(String(a.path)); handles.set(next, String(a.path)); return next++;
      case 'plugin:fs|write': return new Uint8Array(a.data as Uint8Array).byteLength;
      case 'plugin:fs|close': case 'plugin:resources|close': return;
      default: throw new Error(`unexpected ${command}`);
    }
  };
  install(t, 'window', { __TAURI_INTERNALS__: { invoke, transformCallback: () => 0 } });
  install(t, 'document', { documentElement: {}, createElement: () => { throw new Error('No <a download> in the desktop app.'); } });
  return { commands, files };
}

/** One photo with Your frame (the engine's export job) and a 4:5 crop (drawn by Share itself). */
const photo = { id: 'a', name: 'A.jpg', rating: 0, exif: {}, edit: {} } as unknown as V3Photo;
const doc = addShape(newShareDoc(), 'a', 'ig45', undefined, true, ['a']);

/** An engine whose export job saves one file wherever the request says, as the real job does. */
function engineStub() {
  const requests: V3ExportRequest[] = [];
  const saves: Promise<void>[] = [];
  const engine = {
    startExport(request: V3ExportRequest) {
      requests.push(request);
      if (request.saveTo) saves.push(request.saveTo.save(new Blob(['frame']), 'A-inflight-frame.jpg'));
      return 'j1';
    },
    detailTiles: async () => [],
    cancelDetail() {},
  } as unknown as V3Engine;
  return { engine, requests, saves };
}

test('on the desktop a Share save with Your frame and other shapes asks for one folder, shared with the export job', async (t) => {
  const app = desktopApp(t, '/Out');
  const { engine, requests, saves } = engineStub();
  const result = await saveShapes(engine, [photo], doc, { file: 'jpeg', quality: 92, overlayCopy: false }, () => {}, new AbortController().signal);
  await Promise.all(saves);
  assert.equal(app.commands.filter((c) => c === 'plugin:dialog|open').length, 1, 'one folder question for the whole save');
  assert.equal(requests.length, 1);
  assert.ok(requests[0].saveTo, 'the export job is given the folder already chosen');
  assert.equal(result.inJob, 1);
  assert.match(app.files[0], /^\/Out\/InFlight Exports\/[^/]+\/A-inflight-frame\.jpg$/);
});

test('on the desktop a cancelled folder question starts no export job and makes nothing', async (t) => {
  const app = desktopApp(t, null);
  const { engine, requests } = engineStub();
  const result = await saveShapes(engine, [photo], doc, { file: 'jpeg', quality: 92, overlayCopy: false }, () => {}, new AbortController().signal);
  assert.equal(app.commands.filter((c) => c === 'plugin:dialog|open').length, 1);
  assert.equal(requests.length, 0, 'no job asks again');
  assert.equal(result.jobId, null);
  assert.deepEqual(result.failed.map((f) => f.reason), ['msgExportCancelled', 'msgExportCancelled']);
  assert.equal(result.done, 2);
  assert.equal(app.files.length, 0);
});
