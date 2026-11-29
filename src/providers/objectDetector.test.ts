import test from 'node:test';
import assert from 'node:assert/strict';
import { modelUpdater } from './modelUpdater.ts';
import { OUTPUT_ROWS, type Box, type Detection } from '../core/objectDetection.ts';

// The page side of the subject detector's workers (objectDetector.ts) with stand-in Workers that keep each search's
// picture as detectorWorker.ts does: a search's picture is handed over once, all its jobs go to the one worker that
// holds it, 'forget' follows its last answer, searches made together use different workers, and a job that fails
// neither leaves its worker busy nor lets the search's other jobs be sent after the worker has let the picture go.

type Posted = { data: Record<string, unknown>; transfer: unknown[] };
const workers: FakeDetectorWorker[] = [];
/** What each stand-in worker answers: the detections for a tile, and a box's sharpness (or a failure). */
const behaviour: {
  found: (tile: Box) => Detection[];
  sharpness: (box: Box) => number | Error;
  run: (call: number) => Float32Array | Error;
} = { found: () => [], sharpness: () => 0.5, run: () => new Float32Array(OUTPUT_ROWS * 85) };
let runs = 0;

class FakeDetectorWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  posted: Posted[] = [];
  /** Every message sent here and every answer sent back, in order. */
  log: string[] = [];
  /** The pictures it holds, by search, as detectorWorker.ts keeps them. */
  pictures = new Map<number, unknown>();
  constructor() { workers.push(this); }
  postMessage(data: Record<string, unknown>, transfer: unknown[] = []) {
    this.posted.push({ data, transfer });
    this.log.push(`in ${String(data.type)}${data.look !== undefined ? ` ${String(data.look)}` : ''}`);
    if (data.type === 'forget') { this.pictures.delete(data.look as number); return; }
    if (data.look !== undefined && data.picture) this.pictures.set(data.look as number, data.picture);
    const answer = this.answer(data); // the real worker reads the picture as the job arrives, before any await
    setTimeout(() => {
      this.log.push(`out ${String(answer.type)}`);
      this.onmessage?.({ data: answer });
    }, 2);
  }
  private answer(data: Record<string, unknown>): Record<string, unknown> {
    const { id } = data;
    if (data.type === 'init') return { type: 'ready', loadMs: 1 };
    if ((data.type === 'look' || data.type === 'sharpness') && !this.pictures.has(data.look as number)) {
      return { type: 'error', id, message: 'The picture for this search is missing.' };
    }
    if (data.type === 'look') return { type: 'found', id, detections: behaviour.found(data.tile as Box), runMs: 1 };
    if (data.type === 'sharpness') {
      const sharpness = behaviour.sharpness(data.box as Box);
      return sharpness instanceof Error ? { type: 'error', id, message: sharpness.message } : { type: 'sharp', id, sharpness };
    }
    if (data.type === 'run') {
      const out = behaviour.run((runs += 1));
      return out instanceof Error ? { type: 'error', id, message: out.message } : { type: 'result', id, data: out, runMs: 1 };
    }
    return { type: 'error', id, message: 'unknown' };
  }
  terminate() {}
}

const bitmaps: Array<{ width: number; height: number; closed: boolean; close(): void }> = [];
const globals = globalThis as Record<string, unknown>;
globals.Worker = FakeDetectorWorker;
globals.HTMLImageElement = class {};
Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 4 }, configurable: true }); // two workers
globals.createImageBitmap = async (source: { width: number; height: number }) => {
  const bitmap = { width: source.width, height: source.height, closed: false, close() { this.closed = true; } };
  bitmaps.push(bitmap);
  return bitmap;
};
// The checked model, as an installed update would give it (no network, no checksum of a real file here).
(modelUpdater as unknown as { installed: (id: string) => Promise<unknown> }).installed = async () => ({ bytes: new ArrayBuffer(64), sha256: 'test' });

type Detector = typeof import('./objectDetector.ts');
/** A fresh copy of objectDetector.ts (its worker pool is made once per page), so each case starts with new workers. */
const freshDetector = (name: string): Promise<Detector> => import(`./objectDetector.ts?${name}`) as Promise<Detector>;

const photo = { width: 2000, height: 1500 } as unknown as HTMLCanvasElement;
const bird = (x: number, score = 0.9): Detection => ({ label: 'bird', classId: 14, score, box: { x, y: 100, w: 200, h: 150 } }) as Detection;

function jobsOf(worker: FakeDetectorWorker) {
  return worker.posted.filter((p) => p.data.type === 'look' || p.data.type === 'sharpness' || p.data.type === 'run');
}
const pictureHandovers = () => workers.flatMap((w) => w.posted).filter((p) => p.transfer.some((t) => bitmaps.includes(t as never))).length;

test('one search: its picture is handed over once, every job goes to one worker, and forget follows the last answer', async () => {
  const before = workers.length;
  const bitmapsBefore = bitmaps.length;
  behaviour.found = () => [bird(100), bird(600, 0.8), bird(1200, 0.7)];
  behaviour.sharpness = (box) => box.x / 10_000;
  const detector = await freshDetector('one-search');
  const found = await detector.findSubjectsSamePass(photo);
  assert.equal(found.length, 3);
  assert.deepEqual(found.map((f) => f.sharpness).sort(), [0.01, 0.06, 0.12]);
  const mine = workers.slice(before);
  assert.equal(mine.length, 2, 'two workers on four cores');
  const used = mine.filter((w) => jobsOf(w).length > 0);
  assert.equal(used.length, 1, 'every job of the search went to the one worker that holds its picture');
  assert.equal(jobsOf(used[0]).length, 4, 'one look and three sharpness checks');
  assert.equal(bitmaps.length - bitmapsBefore, 1);
  assert.equal(pictureHandovers(), 1, 'the picture is in a transfer list exactly once');
  assert.equal(jobsOf(used[0])[0].data.picture, bitmaps.at(-1), 'it goes with the first job');
  assert.ok(jobsOf(used[0]).slice(1).every((p) => !('picture' in p.data)), 'later jobs name the search instead');
  const forgets = used[0].log.filter((entry) => entry.startsWith('in forget'));
  assert.equal(forgets.length, 1, "'forget' is sent once");
  assert.equal(used[0].log.at(-1), forgets[0], "'forget' comes after the last answer");
  assert.equal(used[0].log.filter((e) => e.startsWith('out error')).length, 0);
  assert.equal(used[0].pictures.size, 0, 'the worker has let the picture go');
});

test('two searches made together use two workers, each with its own picture', async () => {
  const before = workers.length;
  behaviour.found = () => [bird(100)];
  behaviour.sharpness = () => 0.4;
  const detector = await freshDetector('two-searches');
  const [a, b] = await Promise.all([detector.findSubject(photo), detector.findSubject(photo)]);
  assert.equal(a?.sharpness, 0.4);
  assert.equal(b?.sharpness, 0.4);
  const mine = workers.slice(before);
  const looks = mine.map((w) => new Set(jobsOf(w).map((p) => p.data.look)));
  assert.deepEqual(looks.map((s) => s.size), [1, 1], 'one search on each worker');
  assert.notDeepEqual([...looks[0]], [...looks[1]]);
  for (const w of mine) assert.equal(w.posted.filter((p) => p.data.type === 'forget').length, 1);
});

test('when one sharpness check fails, the search fails, its waiting checks are dropped, and the worker stays usable', async () => {
  const before = workers.length;
  behaviour.found = () => [bird(100), bird(600, 0.8), bird(1200, 0.7), bird(1700, 0.6)];
  behaviour.sharpness = (box) => (box.x === 100 ? new Error('Canvas unavailable') : 0.3);
  const detector = await freshDetector('sharpness-fails');
  await assert.rejects(detector.findSubjectsSamePass(photo), /Canvas unavailable/);
  await new Promise((resolve) => setTimeout(resolve, 30)); // anything still to be sent would be sent by now
  const mine = workers.slice(before);
  const used = mine.find((w) => jobsOf(w).length > 0)!;
  const forgetAt = used.log.indexOf(used.log.find((e) => e.startsWith('in forget'))!);
  assert.ok(forgetAt >= 0, "'forget' was sent");
  assert.ok(used.log.slice(forgetAt + 1).every((e) => !e.startsWith('in ')), 'nothing of the search is sent after forget');
  assert.equal(used.log.filter((e) => e === 'out error').length, 1, 'no job failed for a missing picture');
  // The worker is free again: three searches at once (more than the workers) all finish.
  behaviour.sharpness = () => 0.2;
  const again = await Promise.all([detector.findSubject(photo), detector.findSubject(photo), detector.findSubject(photo)]);
  assert.deepEqual(again.map((f) => f?.sharpness), [0.2, 0.2, 0.2]);
});

test('without a picture for the workers, a failed job frees its worker for the jobs waiting for any worker', async () => {
  const before = workers.length;
  const keepBitmap = globals.createImageBitmap;
  globals.createImageBitmap = async () => { throw new Error('no bitmap'); };
  const keepDocument = globals.document;
  globals.document = {
    createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ imageSmoothingQuality: 'low', drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) }),
    }),
  };
  try {
    runs = 0;
    behaviour.run = (call) => (call === 1 ? new Error('The subject detector returned an unexpected result.') : new Float32Array(OUTPUT_ROWS * 85));
    const detector = await freshDetector('unbound');
    // Three searches, two workers: the third waits for any worker; the first job fails and must hand its worker on.
    const results = await Promise.allSettled([detector.findSubject(photo), detector.findSubject(photo), detector.findSubject(photo)]);
    assert.equal(results.filter((r) => r.status === 'rejected').length, 1);
    assert.equal(results.filter((r) => r.status === 'fulfilled' && r.value === null).length, 2, 'the others finish (nothing found)');
    const mine = workers.slice(before);
    assert.equal(mine.flatMap(jobsOf).length, 3);
    assert.ok(mine.flatMap(jobsOf).every((p) => p.data.type === 'run' && p.data.look === undefined), 'drawn here, sent to any worker');
    assert.ok(mine.every((w) => !w.posted.some((p) => p.data.type === 'forget')), 'nothing to forget');
  } finally {
    globals.createImageBitmap = keepBitmap;
    globals.document = keepDocument;
    behaviour.run = () => new Float32Array(OUTPUT_ROWS * 85);
  }
});
