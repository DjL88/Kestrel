import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { entryFits, fingerprintOf, MEASURE_VERSION, sanitiseMeasureEntry, trimMeasureCache, type MeasureEntry } from './measureCache';

/**
 * The files that decide a photo's measures and tile. When one changes, the kept measures may no longer be what measuring
 * gives now: bump MEASURE_VERSION in measureCache.ts (every kept entry is then measured again) and update this hash.
 */
const MEASURING = ['src/v3/engine/measureWorker.ts', 'src/core/cullDetail.ts', 'src/core/cullSignals.ts', 'src/v3/engine/decode.ts'];
const PINNED: Record<number, string> = {
  1: '4e5ef7d255de6fb9f0627637c0851666f08bd1d31cbb381983f7b166c330a340',
  // 2: #2151 measures a linked RAW from ranged reads (the worker takes prefetched previews).
  2: 'aabc76daaf9c2cea27e568f399ab52585648e72753a6e8d43137f365460894ef',
  // 3: #2192 keeps the file's own capture dates (CaptureStamp) for Share › Include camera details.
  3: '4240ad5c48676db9e9009bdf300846b69b58aa5895469698c9e02c1d6c395660',
  // 4: the measure reads the file's GPS position, for its place name (V3 place names, 1 Dec 2026).
  4: '26424161665a5016aa8029b2074caf3b40ebb0c7f31ae124f7650821a2b7fb36',
};

test('kept measures are invalidated when the measuring code changes (bump MEASURE_VERSION and update the hash here)', () => {
  const hash = createHash('sha256');
  for (const file of MEASURING) {
    hash.update(`${file}\n`);
    // Line endings normalised, so a Windows checkout gives the same hash.
    hash.update(readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'));
  }
  assert.equal(hash.digest('hex'), PINNED[MEASURE_VERSION],
    `The measuring code changed. Bump MEASURE_VERSION in src/v3/engine/measureCache.ts and pin the new hash for it here.`);
});

const head = (fill: number, at = -1, value = 0) => { const b = new Uint8Array(16 * 1024).fill(fill); if (at >= 0) b[at] = value; return b; };

test('the fingerprint tells files apart by their first bytes and size, and is stable', () => {
  const a = fingerprintOf(head(1), 1_000_000);
  assert.equal(a, fingerprintOf(head(1), 1_000_000));
  assert.notEqual(a, fingerprintOf(head(1, 9000, 7), 1_000_000), 'one byte different (a capture time, a camera id)');
  assert.notEqual(a, fingerprintOf(head(1), 1_000_001), 'a different size');
  assert.notEqual(fingerprintOf(head(0, 0, 1), 10), fingerprintOf(head(0, 1, 1), 10), 'the same byte in another place');
  assert.match(a, /^[0-9a-f]{16}:16384$/);
});

const measures = { peakSharpness: 0.5, focusSharpness: null, exposure: 0.4, clippedHighlights: 0, clippedShadows: 0, noise: 0.1, separation: 0.3, dhash: 'abcd', meanLab: [50, 0, 0], score: 0.7, reasons: [] };
const entry = (over: Partial<MeasureEntry> = {}): MeasureEntry => ({
  version: MEASURE_VERSION, fingerprint: 'f', kind: 'jpeg', exif: { model: 'NIKON Z 8' }, measures: measures as never,
  thumb: new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }), width: 512, height: 341, usedAt: 1, ...over,
});

test('kept measures are given back only to this very file, measured the way photos are measured now', () => {
  assert.equal(entryFits(entry(), { fingerprint: 'f', kind: 'jpeg' }), true);
  assert.equal(entryFits(entry(), { fingerprint: 'g', kind: 'jpeg' }), false, 'another file with the same name, size and date');
  assert.equal(entryFits(entry(), { fingerprint: 'f', kind: 'raw' }), false, 'detected as another format');
  assert.equal(entryFits(entry({ version: MEASURE_VERSION - 1 }), { fingerprint: 'f', kind: 'jpeg' }), false, 'measured an older way');
  assert.equal(entryFits(null, { fingerprint: 'f', kind: 'jpeg' }), false);
});

test('a stored entry is read back strictly: anything malformed is measured again', () => {
  assert.ok(sanitiseMeasureEntry(entry()));
  assert.equal(sanitiseMeasureEntry(entry({ fullPixels: { width: 8256, height: 5504 } }))?.fullPixels?.width, 8256);
  assert.equal(sanitiseMeasureEntry({ ...entry(), thumb: 'not a blob' }), null);
  assert.equal(sanitiseMeasureEntry({ ...entry(), thumb: new Blob([]) }), null, 'an empty tile');
  assert.equal(sanitiseMeasureEntry({ ...entry(), kind: 'unsupported' }), null);
  assert.equal(sanitiseMeasureEntry({ ...entry(), measures: { ...measures, score: 'high' } }), null);
  assert.equal(sanitiseMeasureEntry({ ...entry(), version: '1' }), null);
  assert.equal(sanitiseMeasureEntry(null), null);
});

test('a kept place is read back strictly: a malformed one is dropped (worked out again), never trusted', () => {
  const place = { near: 'Rhayader', region: 'Wales', country: 'GB' };
  assert.deepEqual(sanitiseMeasureEntry(entry({ place }))?.place, place);
  assert.deepEqual(sanitiseMeasureEntry(entry({ place: {} }))?.place, {}, 'nothing named nearby is kept too');
  assert.equal(sanitiseMeasureEntry(entry())?.place, undefined, 'not worked out yet');
  assert.equal(sanitiseMeasureEntry({ ...entry(), place: { near: 42 } })?.place, undefined);
  assert.equal(sanitiseMeasureEntry({ ...entry(), place: { country: 'Wales' } })?.place, undefined);
  assert.equal(sanitiseMeasureEntry({ ...entry(), place: 'Rhayader' })?.place, undefined);
  assert.ok(sanitiseMeasureEntry({ ...entry(), place: 'Rhayader' }), 'the measures themselves are still good');
});


/** Minimal event-driven stand-in for the IndexedDB transaction, with no bulk-value API. */
function trimDb(rows: { key: string; value: unknown }[], abort = false) {
  const deleted: string[] = [];
  let scans = 0;
  let transactions = 0;
  let completed = false;
  const tx = { oncomplete: () => {}, onabort: () => {}, error: null, objectStore: (_name: string) => store };
  const finish = () => queueMicrotask(() => {
    completed = true;
    if (abort) tx.onabort();
    else tx.oncomplete();
  });
  const store = {
    count() {
      const req = { result: rows.length, onsuccess: () => {} };
      queueMicrotask(() => { req.onsuccess(); if (!scans) finish(); });
      return req;
    },
    openCursor() {
      scans++;
      const req = { result: null as null | { primaryKey: string; value: unknown; continue(): void }, onsuccess: () => {} };
      let i = 0;
      const advance = () => queueMicrotask(() => {
        const row = rows[i++];
        req.result = row ? { primaryKey: row.key, value: row.value, continue: advance } : null;
        req.onsuccess();
        if (!row) finish();
      });
      advance();
      return req;
    },
    delete(key: string) { deleted.push(key); },
  };
  const db = { transaction(name: string, mode: string) {
    assert.equal(name, 'measures');
    assert.equal(mode, 'readwrite');
    transactions++;
    return tx;
  } } as unknown as IDBDatabase;
  return { db, deleted, scans: () => scans, transactions: () => transactions, completed: () => completed };
}

test('cache trim scans one record at a time and evicts only the oldest entries in one transaction', async () => {
  const fake = trimDb([
    { key: 'a', value: entry({ usedAt: 100 }) },
    { key: 'b', value: entry({ usedAt: 5 }) },
    { key: 'c', value: { usedAt: 'invalid' } },
    { key: 'd', value: entry({ usedAt: 10 }) },
    { key: 'e', value: entry({ usedAt: 200 }) },
  ]);
  await trimMeasureCache(fake.db, 3);
  assert.deepEqual(fake.deleted, ['c', 'b']);
  assert.equal(fake.scans(), 1);
  assert.equal(fake.transactions(), 1);
  assert.equal(fake.completed(), true);
});

test('cache trim does not scan values when already within the limit', async () => {
  const fake = trimDb([{ key: 'a', value: entry() }]);
  await trimMeasureCache(fake.db, 1);
  assert.equal(fake.scans(), 0);
  assert.deepEqual(fake.deleted, []);
});

test('cache trim reports an aborted transaction rather than claiming completion', async () => {
  const fake = trimDb([{ key: 'a', value: entry() }], true);
  await assert.rejects(trimMeasureCache(fake.db, 1), /trim aborted/);
});
