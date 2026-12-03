import assert from 'node:assert/strict';
import test from 'node:test';
import type { PersistedPhoto } from './helpers';
import { indexedDbBackend, openLocationStore, openPhotoStore, type PhotoSaveState } from './persistence';

const value = (rating: number): PersistedPhoto => ({ decision: null, rating, picked: false, recipe: null, strength: 1 });
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function fakeIndexedDb() {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  let offline = false;
  const transactions: { batch: Map<string, PersistedPhoto>; commit: () => void; abort: () => void }[] = [];
  const written = new Map<string, PersistedPhoto>();
  const idb = {
    open() {
      const req = { result: {
        close() {},
        transaction(_store: string, mode: IDBTransactionMode, options: IDBTransactionOptions) {
          assert.equal(mode, 'readwrite');
          assert.equal(options.durability, 'strict');
          const batch = new Map<string, PersistedPhoto>();
          const tx = { oncomplete: () => {}, onabort: () => {}, objectStore: () => ({ put: (v: PersistedPhoto, k: string) => batch.set(k, v) }),
            abort: () => queueMicrotask(() => tx.onabort()) };
          transactions.push({ batch, commit: () => {
            for (const [k, v] of batch) written.set(k, v);
            tx.oncomplete();
          }, abort: tx.abort });
          return tx;
        },
      }, onsuccess: () => {}, onerror: () => {} };
      queueMicrotask(() => (offline ? req.onerror : req.onsuccess)());
      return req;
    },
  };
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: idb });
  return { transactions, written, online: (yes: boolean) => { offline = !yes; },
    restore: () => {
      if (original) Object.defineProperty(globalThis, 'indexedDB', original);
      else Reflect.deleteProperty(globalThis, 'indexedDB');
    },
  };
}

test('aborted writes remain pending and an overlapping flush cannot lose the latest value', async () => {
  const db = fakeIndexedDb();
  try {
    const states: PhotoSaveState[] = [];
    const photos = openPhotoStore((state) => states.push(state));
    photos.write('same', value(1));
    const saving = photos.flush();
    await turn();
    assert.equal(db.transactions[0].batch.get('same')?.rating, 1);
    photos.write('same', value(3));
    assert.equal(photos.flush(), saving);
    assert.equal((await photos.read('same'))?.rating, 3);
    db.transactions[0].abort();
    await saving;
    assert.deepEqual(states, ['saving', 'failed']);
    assert.equal(db.written.size, 0);
    assert.equal((await photos.read('same'))?.rating, 3);
    const retry = photos.flush();
    await turn();
    assert.equal(db.transactions[1].batch.get('same')?.rating, 3);
    photos.write('same', value(5));
    db.transactions[1].commit();
    await turn();
    assert.deepEqual(states, ['saving', 'failed', 'saving'], 'not saved until the newer transaction completes');
    assert.equal(db.transactions[2].batch.get('same')?.rating, 5);
    db.transactions[2].commit();
    await retry;
    assert.deepEqual(states, ['saving', 'failed', 'saving', 'saved']);
    assert.equal(db.written.get('same')?.rating, 5);
  } finally { db.restore(); }
});

test('retry can reopen IndexedDB when the first open failed', async () => {
  const db = fakeIndexedDb();
  try {
    const states: PhotoSaveState[] = [];
    const photos = openPhotoStore((state) => states.push(state));
    db.online(false);
    photos.write('same', value(4));
    await photos.flush();
    assert.equal(db.transactions.length, 0);
    assert.deepEqual(states, ['saving', 'failed']);
    db.online(true);
    const retry = photos.flush();
    await turn();
    db.transactions[0].commit();
    await retry;
    assert.equal(db.written.get('same')?.rating, 4);
    assert.deepEqual(states, ['saving', 'failed', 'saving', 'saved']);
  } finally { db.restore(); }
});


test('strict location storage waits for transaction completion and can retry after abort', async () => {
  const db = fakeIndexedDb();
  try {
    const backend = indexedDbBackend('locations-test', 'projects', true)!;
    let completed = false;
    const first = backend.put('project', value(1)).then(() => { completed = true; });
    const rejected = assert.rejects(first, /did not commit/);
    await turn();
    assert.equal(completed, false);
    db.transactions[0].abort();
    await rejected;
    const retry = backend.put('project', value(3)).then(() => { completed = true; });
    await turn();
    assert.equal(completed, false);
    db.transactions[1].commit();
    await retry;
    assert.equal(completed, true);
    assert.equal(db.written.get('project')?.rating, 3);
  } finally { db.restore(); }
});

test('relink confirmation waits for a commit and a refused location stays queued', async () => {
  const db = fakeIndexedDb();
  const entry = { files: [{ path: '/new/robin.jpg', name: 'robin.jpg', size: 500, lastModified: 123 }], dropped: [] };
  try {
    const store = openLocationStore(indexedDbBackend('locations-test', 'projects', true));
    let uncommitted = true;
    const attempt = store.writeConfirmed('shoot', entry).then((saved) => { uncommitted = false; return saved; });
    await turn();
    assert.equal(uncommitted, true);
    db.transactions[0].abort();
    assert.equal(await attempt, false);
    assert.deepEqual(await store.read('shoot'), entry);
    assert.equal(db.written.has('shoot'), false);
    const retry = store.flush();
    await turn();
    db.transactions[1].commit();
    await retry;
    assert.deepEqual(db.written.get('shoot'), entry);
    const second = store.writeConfirmed('shoot', entry);
    await turn();
    db.transactions[2].commit();
    assert.equal(await second, true);
    assert.equal(await openLocationStore(null).writeConfirmed('shoot', entry), false);
  } finally { db.restore(); }
});
