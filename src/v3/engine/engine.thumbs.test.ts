/**
 * Every photo in Choose has a picture once measured, burst members included, and keeps it (owner, 1 Dec 2026: burst
 * stack tiles showed only "×2"/"×3" with no picture). The cause was CSS (#2117: the badge shared the burst overlay's
 * class); this pins the engine's side: each measured photo has its own grid preview URL, the URL is not let go while the
 * shoot is open (regrouping, decisions and stars never revoke it), and only dispose releases it. Driven under Node with
 * a stand-in measure worker (four copies of one frame: one burst) and an in-memory IndexedDB, as engine.notify.test.ts.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { MeasureJob, MeasureReply } from './protocol';
import type { V3Engine, V3Measures } from '../contract';

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  private readonly kind: 'measure' | 'edit';

  constructor(url: URL | string) {
    this.kind = String(url).includes('measureWorker') ? 'measure' : 'edit';
  }

  terminate() { /* nothing running */ }

  postMessage(message: unknown) {
    if (this.kind !== 'measure') return;
    const job = message as MeasureJob;
    const measures: V3Measures = {
      peakSharpness: 0.8, focusSharpness: null, exposure: 0.8, clippedHighlights: 0, clippedShadows: 0, noise: 2, separation: 0.5,
      dhash: '0000000000000000', meanLab: [50, 0, 0], score: 80, reasons: [],
    };
    const reply: MeasureReply = { type: 'measured', job: job.job, exif: {}, measures, thumb: new Blob(['t']), width: 64, height: 48 };
    setTimeout(() => this.onmessage?.({ data: reply }), 0);
  }
}

const rows = new Map<string, unknown>();
function fakeRequest<T>(result: () => T) {
  const req: { result?: T; onsuccess?: () => void; onerror?: () => void } = {};
  setTimeout(() => { req.result = result(); req.onsuccess?.(); }, 0);
  return req;
}
const fakeDb = {
  objectStoreNames: { contains: () => true },
  createObjectStore() { /* already there */ },
  close() { /* nothing open */ },
  transaction() {
    const tx: { oncomplete?: () => void; onerror?: () => void; onabort?: () => void; objectStore: () => unknown } = {
      objectStore: () => ({
        get: (key: string) => fakeRequest(() => structuredClone(rows.get(key))),
        put: (value: unknown, key: string) => { rows.set(key, structuredClone(value)); setTimeout(() => tx.oncomplete?.(), 0); },
      }),
    };
    return tx;
  },
};

const g = globalThis as unknown as Record<string, unknown>;
g.Worker = FakeWorker;
g.indexedDB = { open: () => fakeRequest(() => fakeDb) };
g.document = { body: { appendChild() {} }, createElement: () => ({ click() {}, remove() {}, style: {} }), hidden: true };
const realSetTimeout = setTimeout;
g.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
  const timer = realSetTimeout(fn, ms, ...rest);
  if ((ms ?? 0) >= 2_000) (timer as unknown as { unref?: () => void }).unref?.();
  return timer;
}) as typeof setTimeout;

const revoked = new Set<string>();
const realRevoke = URL.revokeObjectURL.bind(URL);
URL.revokeObjectURL = (url: string) => { revoked.add(url); realRevoke(url); };

const settle = async (until: () => boolean, ms = 4000) => {
  const start = Date.now();
  while (!until()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(80).fill(1)])], name, { type: 'image/jpeg', lastModified: 1 });
const NAMES = ['k1.jpg', 'k2.jpg', 'k3.jpg', 'k4.jpg'];

test('every measured photo of a burst has its own picture, and keeps it while the shoot is open', async () => {
  const { createV3Engine } = await import('./engine');
  const engine: V3Engine = createV3Engine();
  engine.addFiles(NAMES.map(jpeg));
  await settle(() => engine.snapshot().counts.measured === NAMES.length);
  // Grouped: one burst of four (the same frame four times).
  await settle(() => engine.snapshot().photos.every((p) => p.groupSize === NAMES.length));

  const photos = engine.snapshot().photos;
  const urls = photos.map((p) => p.thumbUrl);
  for (const p of photos) assert.ok(p.thumbUrl && p.thumbUrl.startsWith('blob:'), `${p.name} has a picture once measured`);
  assert.equal(new Set(urls).size, NAMES.length, 'each photo has its own picture, not a shared or missing one');

  // A decision, stars and the regroup they cause never let a picture go.
  engine.setDecision(photos[1].id, 'keep');
  engine.setRating(photos[2].id, 3);
  await wait(600);
  const after = engine.snapshot().photos;
  assert.deepEqual(after.map((p) => p.thumbUrl), urls, 'the same picture after regrouping');
  for (const url of urls) assert.ok(!revoked.has(url!), 'no tile picture is revoked while the shoot is open');

  engine.dispose();
  for (const url of urls) assert.ok(revoked.has(url!), 'released when the shoot is closed');
});
