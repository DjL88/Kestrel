import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHandleStoreForTests, statWebLinks, webAccess, webLinkedFile } from './v3WebFiles';
import type { KeyValueBackend } from '../v3/engine/persistence';
import { webLink } from '../core/webFileLinks';

type Permission = 'granted' | 'denied' | 'prompt';

/** A pretend folder of files, shaped like the browser's handles (only what the adapter calls). */
function folder(name: string, files: Record<string, { bytes: number; time: number } | null>, permission: { now: Permission; onAsk: Permission }) {
  const asked: string[] = [];
  const fileHandle = (fileName: string) => ({
    kind: 'file' as const,
    name: fileName,
    async getFile() {
      const entry = files[fileName];
      if (!entry) throw new DOMException('gone', 'NotFoundError');
      if (permission.now !== 'granted') throw new DOMException('not allowed', 'NotAllowedError');
      return new File([new Uint8Array(entry.bytes)], fileName, { lastModified: entry.time });
    },
  });
  const dir = {
    kind: 'directory' as const,
    name,
    async getFileHandle(fileName: string) {
      if (!(fileName in files) || !files[fileName]) throw new DOMException('gone', 'NotFoundError');
      return fileHandle(fileName);
    },
    async getDirectoryHandle(): Promise<never> { throw new DOMException('none', 'NotFoundError'); },
    async *values() { for (const fileName of Object.keys(files)) if (files[fileName]) yield fileHandle(fileName); },
    async queryPermission() { return permission.now; },
    async requestPermission() { asked.push(name); permission.now = permission.onAsk; return permission.now; },
  };
  return { dir, asked };
}

function memoryStore(entries: Record<string, unknown>): KeyValueBackend {
  const map = new Map(Object.entries(entries));
  return { get: async (key) => map.get(key), put: async (key, value) => { map.set(key, value); }, remove: async (key) => { map.delete(key); } };
}

const T0 = 1_700_000_000_000;

test('a kept folder reopens: each photo is found by its names, with its size and time; a gone one is null', async () => {
  const { dir } = folder('Kingfishers', { 'a.jpg': { bytes: 10, time: T0 }, 'b.jpg': null }, { now: 'granted', onAsk: 'granted' });
  setHandleStoreForTests(memoryStore({ root1: dir }));
  const links = [webLink('root1', ['Kingfishers', 'a.jpg'])!, webLink('root1', ['Kingfishers', 'b.jpg'])!, webLink('unknown', ['x.jpg'])!];
  assert.deepEqual(await statWebLinks(links), [{ size: 10, lastModified: T0 }, null, null]);
});

test('after a restart the browser must be allowed again: counted, asked only when allowed to ask, and a refusal is kept', async () => {
  const permission = { now: 'prompt' as Permission, onAsk: 'denied' as Permission };
  const { dir, asked } = folder('Kingfishers', { 'a.jpg': { bytes: 10, time: T0 } }, permission);
  setHandleStoreForTests(memoryStore({ root1: dir }));
  const links = [webLink('root1', ['Kingfishers', 'a.jpg'])!];
  assert.deepEqual(await webAccess(links, false), { granted: 0, needed: 1 });
  assert.deepEqual(asked, [], 'never asked without the person pressing something');
  assert.deepEqual(await webAccess(links, true), { granted: 0, needed: 1 });
  assert.deepEqual(asked, ['Kingfishers']);
  // Not allowed: the photo cannot be read, so it is listed as not found rather than shown wrongly.
  assert.deepEqual(await statWebLinks(links), [null]);
  permission.onAsk = 'granted';
  assert.deepEqual(await webAccess(links, true), { granted: 1, needed: 0 });
  assert.deepEqual(await statWebLinks(links), [{ size: 10, lastModified: T0 }]);
});

test('a kept photo is read only while it is still the photo that was added; its recorded time is kept on the File', async () => {
  const files: Record<string, { bytes: number; time: number } | null> = { 'a.jpg': { bytes: 10, time: T0 + 1_000 } };
  const { dir } = folder('Kingfishers', files, { now: 'granted', onAsk: 'granted' });
  setHandleStoreForTests(memoryStore({ root1: dir }));
  const path = webLink('root1', ['Kingfishers', 'a.jpg'])!;
  // Recorded with the card's rounded time (within two seconds), as a relinked copy can be.
  const linked = webLinkedFile({ path, name: 'a.jpg', size: 10, lastModified: T0 });
  const file = await linked.read();
  assert.equal(file.size, 10);
  assert.equal(file.lastModified, T0, 'its decisions are keyed by the recorded time');
  assert.equal((await linked.head(4)).byteLength, 4);
  const ranges = await linked.openRanges!();
  assert.equal(ranges.blob.size, 10);
  await ranges.done();
  // A different file now (another size): refused, never shown as this photo.
  files['a.jpg'] = { bytes: 11, time: T0 };
  await assert.rejects(linked.read(), /differs/);
  // Gone: refused.
  files['a.jpg'] = null;
  await assert.rejects(linked.read());
});

test('storage refused: nothing is kept, nothing throws', async () => {
  setHandleStoreForTests(null);
  assert.deepEqual(await statWebLinks([webLink('r', ['a.jpg'])!]), [null]);
  assert.deepEqual(await webAccess([webLink('r', ['a.jpg'])!], true), { granted: 0, needed: 0 });
});
