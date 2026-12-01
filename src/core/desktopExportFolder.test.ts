import assert from 'node:assert/strict';
import test from 'node:test';
import { createDesktopFolderDestination, type DesktopExportIO } from './desktopExportFolder';
import type { ExclusiveWriteHandle } from './exclusiveExportWrite';

function memoryFolder() {
  const files = new Map<string, Uint8Array>();
  const dirs: string[] = [];
  const io: DesktopExportIO = {
    async join(...parts) { return parts.join('/'); },
    async mkdir(path) { dirs.push(path); },
    async openExclusive(path): Promise<ExclusiveWriteHandle> {
      if (files.has(path)) throw new Error('File already exists');
      const chunks: Uint8Array[] = [];
      return {
        async write(bytes) { chunks.push(bytes.slice()); return bytes.length; },
        async close() {
          const size = chunks.reduce((sum, part) => sum + part.length, 0);
          const buffer = new Uint8Array(size);
          let offset = 0;
          for (const part of chunks) { buffer.set(part, offset); offset += part.length; }
          files.set(path, buffer);
        },
      };
    },
    async removeIncomplete(path) { files.delete(path); },
  };
  return { files, dirs, io };
}
const file = (name: string, content: string) => new File([content], name, { type: 'image/jpeg' });

test('a desktop batch saves to its chosen run folder and format subfolders', async () => {
  const store = memoryFolder();
  const destination = createDesktopFolderDestination('/chosen/Kestrel Exports/run-123', store.io);
  const signal = new AbortController().signal;
  await destination.save(file('kingfisher.jpg', 'detail'), 'Instagram', signal);
  await destination.save(file('dunnock.jpg', 'detail 2'), 'Master', signal);
  assert.equal(new TextDecoder().decode(store.files.get('/chosen/Kestrel Exports/run-123/Instagram/kingfisher.jpg')), 'detail');
  assert.equal(store.files.size, 2);
  assert.deepEqual(store.dirs, ['/chosen/Kestrel Exports/run-123/Instagram', '/chosen/Kestrel Exports/run-123/Master']);
});

test('no-overwrite collision never alters an earlier output', async () => {
  const store = memoryFolder();
  const destination = createDesktopFolderDestination('/chosen/run', store.io);
  const signal = new AbortController().signal;
  await destination.save(file('bird.jpg', 'original output'), 'Master', signal);
  await assert.rejects(destination.save(file('bird.jpg', 'replacement'), 'Master', signal), /already exists/);
  assert.equal(new TextDecoder().decode(store.files.get('/chosen/run/Master/bird.jpg')), 'original output');
});

test('unsafe file and folder names fail closed before opening a file', async () => {
  const store = memoryFolder();
  const destination = createDesktopFolderDestination('/chosen/run', store.io);
  const signal = new AbortController().signal;
  for (const name of ['../bird.jpg', 'CON.jpg', 'LPT1.txt', '.hidden', 'trail. ', 'a/b.jpg']) {
    await assert.rejects(destination.save(file(name, 'pixels'), 'Master', signal), /unsafe filename/);
  }
  for (const folder of ['../Master', 'A/B', 'NUL', 'Master.']) {
    await assert.rejects(destination.save(file('bird.jpg', 'pixels'), folder, signal), /unsafe destination/);
  }
  assert.equal(store.files.size, 0);
});

test('a cancelled batch does not open a destination file', async () => {
  const store = memoryFolder();
  const destination = createDesktopFolderDestination('/chosen/run', store.io);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(destination.save(file('bird.jpg', 'pixels'), 'Master', controller.signal));
  assert.equal(store.files.size, 0);
});

/** The desktop app's one-call write (`writeNew`, createNew): the bytes as they are, never over an existing file. */
function oneCallFolder(options: { failAfter?: number; existsLate?: boolean } = {}) {
  const store = memoryFolder();
  const removed: string[] = [];
  const io: DesktopExportIO = {
    ...store.io,
    async openExclusive() { throw new Error('the one-call write is used'); },
    async removeIncomplete(path) { removed.push(path); store.files.delete(path); },
    async exists(path) { return !options.existsLate && store.files.has(path); },
    async writeNew(path, bytes) {
      if (store.files.has(path)) throw new Error('failed to open file: File exists (os error 17)');
      if (options.failAfter !== undefined) { store.files.set(path, bytes.slice(0, options.failAfter)); throw new Error('disk full'); }
      store.files.set(path, bytes.slice());
    },
  };
  return { files: store.files, removed, io };
}

test('the one-call write saves the same bytes', async () => {
  const store = oneCallFolder();
  const destination = createDesktopFolderDestination('/chosen/run', store.io);
  const bytes = new Uint8Array([0xff, 0xd8, 0, 1, 2, 254, 0xff, 0xd9]);
  await destination.save(new File([bytes], 'bird.jpg'), 'Master', new AbortController().signal);
  assert.deepEqual([...store.files.get('/chosen/run/Master/bird.jpg')!], [...bytes]);
  assert.deepEqual(store.removed, []);
});

test('the one-call write never replaces or removes an existing file', async () => {
  for (const existsLate of [false, true]) {
    const store = oneCallFolder({ existsLate });
    const destination = createDesktopFolderDestination('/chosen/run', store.io);
    const signal = new AbortController().signal;
    await destination.save(file('bird.jpg', 'original output'), 'Master', signal);
    await assert.rejects(destination.save(file('bird.jpg', 'replacement'), 'Master', signal), /already exists|File exists/);
    assert.equal(new TextDecoder().decode(store.files.get('/chosen/run/Master/bird.jpg')), 'original output');
    assert.deepEqual(store.removed, [], 'a file that was already there is never removed');
  }
});

test('the one-call write removes only its own partial file when the write fails', async () => {
  const store = oneCallFolder({ failAfter: 3 });
  const destination = createDesktopFolderDestination('/chosen/run', store.io);
  await assert.rejects(destination.save(file('bird.jpg', 'pixels'), 'Master', new AbortController().signal), /disk full/);
  assert.deepEqual(store.removed, ['/chosen/run/Master/bird.jpg']);
  assert.equal(store.files.has('/chosen/run/Master/bird.jpg'), false);
});

test('the one-call write is not started once the export is stopped', async () => {
  const store = oneCallFolder();
  const destination = createDesktopFolderDestination('/chosen/run', store.io);
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(destination.save(file('bird.jpg', 'pixels'), 'Master', stop.signal));
  assert.equal(store.files.size, 0);
});
