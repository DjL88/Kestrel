/**
 * A reopened shoot is not measured again (Worker D's import bench, 30 Nov 2026): the engine keeps each photo's measures
 * (measureCache.ts) and gives them back to the very same file only. Driven under Node with a stand-in measure worker that
 * counts its jobs, and an in-memory IndexedDB with one table per database, as engine.handRoute.test.ts.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { MeasureJob, MeasureReply } from './protocol';
import type { V3Engine, V3Measures } from '../contract';

let measureJobs = 0;
let nextScore = 50;

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  private readonly measure: boolean;
  constructor(url: URL | string) { this.measure = String(url).includes('measureWorker'); }
  terminate() { /* nothing running */ }
  postMessage(message: unknown) {
    if (!this.measure) return; // no edits in these tests
    const job = message as MeasureJob;
    measureJobs += 1;
    const measures: V3Measures = {
      peakSharpness: 0.8, focusSharpness: null, exposure: 0.5, clippedHighlights: 0, clippedShadows: 0, noise: 2, separation: 0.5,
      dhash: '0123456789abcdef', meanLab: [50, 0, 0], score: (nextScore += 1), reasons: [],
    };
    const reply: MeasureReply = { type: 'measured', job: job.job, exif: { model: 'NIKON Z 8', iso: 800 }, measures, thumb: new Blob(['tile']), width: 64, height: 48 };
    setTimeout(() => this.onmessage?.({ data: reply }), 0);
  }
}

const tables = new Map<string, Map<string, unknown>>();
function fakeRequest<T>(result: () => T) {
  const req: { result?: T; onsuccess?: () => void; onerror?: () => void } = {};
  setTimeout(() => { req.result = result(); req.onsuccess?.(); }, 0);
  return req;
}
const fakeDbNamed = (name: string) => {
  const table = tables.get(name) ?? new Map<string, unknown>();
  tables.set(name, table);
  return {
    objectStoreNames: { contains: () => true },
    createObjectStore() { /* already there */ },
    close() { /* nothing open */ },
    transaction() {
      const tx: { oncomplete?: () => void; onerror?: () => void; onabort?: () => void; objectStore: () => unknown } = {
        objectStore: () => ({
          get: (key: string) => fakeRequest(() => structuredClone(table.get(key))),
          put: (value: unknown, key: string) => { table.set(key, structuredClone(value)); setTimeout(() => tx.oncomplete?.(), 0); },
          count: () => fakeRequest(() => table.size),
        }),
      };
      return tx;
    },
  };
};

const g = globalThis as unknown as Record<string, unknown>;
g.Worker = FakeWorker;
g.indexedDB = { open: (name: string) => fakeRequest(() => fakeDbNamed(name)) };
g.document = { body: { appendChild() {} }, createElement: () => ({ click() {}, remove() {}, style: {} }), hidden: true };
const realSetTimeout = setTimeout;
g.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
  const timer = realSetTimeout(fn, ms, ...rest);
  if ((ms ?? 0) >= 2_000) (timer as unknown as { unref?: () => void }).unref?.();
  return timer;
}) as typeof setTimeout;

const settle = async (until: () => boolean, ms = 4000) => {
  const start = Date.now();
  while (!until()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** A small JPEG-looking file; `mark` changes one byte deep inside (another photo with the same name, size and date). */
const jpeg = (name: string, mark = 1) => {
  const bytes = new Uint8Array(4096).fill(7);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  bytes[3000] = mark;
  return new File([bytes], name, { type: 'image/jpeg', lastModified: 1_700_000_000_000 });
};
const NAMES = ['a.jpg', 'b.jpg', 'c.jpg'];

async function shoot(files: File[]): Promise<V3Engine> {
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  engine.addFiles(files);
  await settle(() => engine.snapshot().counts.measured === files.length);
  return engine;
}

test('a reopened shoot takes its kept measures (no measuring), and only for the very same file', async () => {
  const first = await shoot(NAMES.map((n) => jpeg(n)));
  assert.equal(measureJobs, 3);
  const before = new Map(first.snapshot().photos.map((p) => [p.name, p.measures!.score]));
  await new Promise((resolve) => setTimeout(resolve, 800)); // kept after 500 ms (measureCache.ts)
  first.dispose();

  // Reopened: the same files added again come back measured, with the same measures, tiles and EXIF, and no measure job.
  const again = await shoot(NAMES.map((n) => jpeg(n)));
  assert.equal(measureJobs, 3, 'nothing measured again');
  for (const p of again.snapshot().photos) {
    assert.equal(p.stage, 'measured');
    assert.equal(p.measures!.score, before.get(p.name));
    assert.ok(p.thumbUrl, 'its tile is back');
    assert.equal(p.exif.model, 'NIKON Z 8');
  }
  again.dispose();

  // Another photo with the same name, size and date (a different byte inside): never given b.jpg's measures.
  const other = await shoot([jpeg('b.jpg', 99)]);
  assert.equal(measureJobs, 4, 'measured afresh');
  assert.notEqual(other.snapshot().photos[0].measures!.score, before.get('b.jpg'));
  other.dispose();
});
