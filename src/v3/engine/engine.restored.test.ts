/**
 * The kept choices of an earlier session come back before anything else fills them in: a photo is `restored: false`
 * until its store read has answered, even when the measure answers first (a cold store, a large import), so an XMP
 * sidecar waits and never replaces the person's own reject or stars. Driven under Node with a stand-in measure worker
 * and an in-memory IndexedDB whose reads can be held.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { MeasureJob, MeasureReply } from './protocol';
import type { V3Engine, V3Measures } from '../contract';
import { sidecarStep } from '../ui/sidecars';

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  private readonly measure: boolean;
  constructor(url: URL | string) { this.measure = String(url).includes('measureWorker'); }
  terminate() { /* nothing running */ }
  postMessage(message: unknown) {
    if (!this.measure) return; // no edits in this test
    const job = message as MeasureJob;
    const measures: V3Measures = {
      peakSharpness: 0.8, focusSharpness: null, exposure: 0.8, clippedHighlights: 0, clippedShadows: 0, noise: 2, separation: 0.5,
      dhash: '0000000000000000', meanLab: [50, 0, 0], score: 80, reasons: [],
    };
    const reply: MeasureReply = { type: 'measured', job: job.job, exif: {}, measures, thumb: new Blob(['t']), width: 64, height: 48 };
    setTimeout(() => this.onmessage?.({ data: reply }), 0);
  }
}

/**
 * One store per database, get and put, kept across engines. While `holdReads`, every get from the photo store (the
 * kept choices) waits for `releaseReads`; the measure cache, a database of its own under the same keys, answers at once,
 * so the photos are measured before their choices come back.
 */
const PHOTO_STORE_DB = 'inflight-v3';
let holdReads = false;
const heldReads: (() => void)[] = [];
const releaseReads = () => { holdReads = false; for (const answer of heldReads.splice(0)) answer(); };
function fakeRequest<T>(result: () => T, hold = false) {
  const req: { result?: T; onsuccess?: () => void; onerror?: () => void } = {};
  const answer = () => setTimeout(() => { req.result = result(); req.onsuccess?.(); }, 0);
  if (hold) heldReads.push(answer); else answer();
  return req;
}
const databases = new Map<string, unknown>();
const fakeDb = (name: string) => {
  const rows = new Map<string, unknown>();
  return {
    objectStoreNames: { contains: () => true },
    createObjectStore() { /* already there */ },
    close() { /* nothing open */ },
    transaction() {
      const tx: { oncomplete?: () => void; onerror?: () => void; onabort?: () => void; objectStore: () => unknown } = {
        objectStore: () => ({
          get: (key: string) => fakeRequest(() => structuredClone(rows.get(key)), holdReads && name === PHOTO_STORE_DB),
          put: (value: unknown, key: string) => { rows.set(key, structuredClone(value)); setTimeout(() => tx.oncomplete?.(), 0); },
          delete: (key: string) => { rows.delete(key); setTimeout(() => tx.oncomplete?.(), 0); },
        }),
      };
      return tx;
    },
  };
};

const g = globalThis as unknown as Record<string, unknown>;
g.Worker = FakeWorker;
g.indexedDB = {
  open: (name: string) => fakeRequest(() => {
    if (!databases.has(name)) databases.set(name, fakeDb(name));
    return databases.get(name);
  }),
};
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
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(80).fill(1)])], name, { type: 'image/jpeg', lastModified: 1 });

async function open(): Promise<{ engine: V3Engine; photo: (name: string) => ReturnType<V3Engine['snapshot']>['photos'][number] }> {
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  engine.addFiles([jpeg('a.jpg'), jpeg('b.jpg')]);
  await settle(() => engine.snapshot().counts.measured === 2);
  return { engine, photo: (name) => engine.snapshot().photos.find((p) => p.name === name)! };
}

test('a sidecar waits for the kept choices, even when the photo is measured before the store answers', async () => {
  // Session 1: the person rejects a.jpg and gives it 2 stars.
  let shoot = await open();
  await settle(() => shoot.photo('a.jpg').restored === true, 2000);
  shoot.engine.setDecision(shoot.photo('a.jpg').id, 'reject');
  shoot.engine.setRating(shoot.photo('a.jpg').id, 2);
  await wait(600); // the store writes the choice
  shoot.engine.dispose();
  await wait(50);

  // Session 2: the same files, a slow store. The photos are measured; their reads have not answered yet.
  holdReads = true;
  shoot = await open();
  const a = shoot.photo('a.jpg');
  assert.equal(a.stage, 'measured');
  assert.equal(a.restored, false, 'measured is not restored');
  assert.equal(a.decision, null);
  const words = { rating: 4, decision: 'keep' as const };
  assert.deepEqual(sidecarStep('a.jpg', words, shoot.engine.snapshot().photos, false), { kind: 'wait' }, 'the sidecar waits');

  releaseReads();
  await settle(() => shoot.photo('a.jpg').restored === true && shoot.photo('b.jpg').restored === true);
  assert.equal(shoot.photo('a.jpg').decision, 'reject', 'the kept reject is back');
  assert.equal(shoot.photo('a.jpg').rating, 2);
  assert.deepEqual(sidecarStep('a.jpg', words, shoot.engine.snapshot().photos, false),
    { kind: 'apply', id: a.id, rating: null, keep: false, rejectLeft: false }, 'the person\'s own choices win');
  // A photo with nothing kept is restored too, so its sidecar is not held for ever.
  assert.equal(shoot.photo('b.jpg').decision, null);
  assert.equal(sidecarStep('b.jpg', words, shoot.engine.snapshot().photos, false).kind, 'apply');
  shoot.engine.dispose();
});
