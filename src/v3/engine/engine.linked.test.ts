/**
 * Linked originals (desktop app): a photo added by its path is read when the engine needs it, its format is checked from
 * its first bytes only, and one that has gone or changed is said plainly as unreadable (never another file's pixels).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { MeasureJob, MeasureReply } from './protocol';
import type { V3LinkedFile, V3Measures } from '../contract';

const measured: string[] = [];

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  terminate() { /* nothing running */ }
  postMessage(message: unknown) {
    const job = message as MeasureJob;
    if (job.type !== 'measure') return;
    measured.push(`${job.name}:${job.file.size}`);
    const measures: V3Measures = {
      peakSharpness: 0.8, focusSharpness: null, exposure: 0.8, clippedHighlights: 0, clippedShadows: 0, noise: 2, separation: 0.5,
      dhash: '0000000000000000', meanLab: [50, 0, 0], score: 80, reasons: [],
    };
    const reply: MeasureReply = { type: 'measured', job: job.job, exif: {}, measures, thumb: new Blob(['t']), width: 64, height: 48 };
    setTimeout(() => this.onmessage?.({ data: reply }), 0);
  }
}

const g = globalThis as unknown as Record<string, unknown>;
g.Worker = FakeWorker;
g.document = { hidden: true };

const settle = async (until: () => boolean, ms = 4000) => {
  const start = Date.now();
  while (!until()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(80).fill(1)]);

function linked(path: string, readable: boolean, calls: { head: number; read: number }): V3LinkedFile {
  const name = path.split('/').at(-1)!;
  return {
    path, name, size: JPEG.length, lastModified: 1,
    async head(bytes) { calls.head += 1; return JPEG.slice(0, bytes); },
    async read() {
      calls.read += 1;
      if (!readable) throw new Error('Linked original differs from the photo that was added.');
      return new File([JPEG], name, { type: 'image/jpeg', lastModified: 1 });
    },
  };
}

test('a linked original is checked from its head and read only to be measured; a gone one is unreadable', async () => {
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  const here = { head: 0, read: 0 };
  const gone = { head: 0, read: 0 };
  engine.addFiles([linked('/Volumes/Card/DCIM/a.jpg', true, here), linked('/Volumes/Card/DCIM/b.jpg', false, gone)]);
  await settle(() => engine.snapshot().photos.length === 2 && engine.snapshot().counts.arriving === 0);
  const [a, b] = engine.snapshot().photos;
  assert.equal(a.stage, 'measured');
  assert.equal(here.head, 1, 'the format check reads the first bytes only');
  assert.equal(here.read, 1, 'read once, for the measure');
  assert.deepEqual(measured, [`a.jpg:${JPEG.length}`]);
  assert.equal(b.stage, 'unreadable');
  assert.equal(b.problem, 'problemCouldNotRead');
  engine.dispose();
});

test('pausing and resuming import defers new work, and stop frees a stalled linked read', async () => {
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  try {
    const calls = { head: 0, read: 0 };
    const stalled = linked('/card/stalled.jpg', true, calls);
    stalled.head = () => new Promise(() => {});
    const later = linked('/card/after-pause.jpg', true, calls);
    engine.addFiles([stalled, later]);
    const job = engine.snapshot().jobs.find((entry) => entry.kind === 'import')!;
    engine.pauseJob(job.id, true);
    assert.equal(engine.snapshot().jobs.find((entry) => entry.id === job.id)?.status, 'paused');
    assert.equal(calls.read, 0);
    engine.pauseJob(job.id, false);
    assert.equal(engine.snapshot().jobs.find((entry) => entry.id === job.id)?.status, 'running');
    await new Promise((resolve) => setTimeout(resolve, 10));
    engine.stopJob(job.id);
    assert.equal(engine.snapshot().jobs.find((entry) => entry.id === job.id)?.status, 'stopped');
    assert.equal(engine.snapshot().counts.arriving, 0);
    engine.addFiles([later]);
    await settle(() => engine.snapshot().photos.some((photo) => photo.name === later.name && photo.stage === 'measured'));
  } finally {
    engine.dispose();
  }
});

test('a linked read that stalls before any worker message times out and the next photo is measured', async () => {
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  const setTimer = globalThis.setTimeout;
  globalThis.setTimeout = ((callback: () => void, ms: number) => setTimer(callback, ms === 60_000 ? 50 : ms)) as typeof setTimeout;
  try {
    const calls = { head: 0, read: 0 };
    const stalled = linked('/card/stalled-input.jpg', true, calls);
    stalled.read = () => new Promise(() => {});
    const healthy = linked('/card/healthy.jpg', true, calls);
    engine.addFiles([stalled, healthy]);
    await settle(() => engine.snapshot().photos.length === 2 && engine.snapshot().counts.arriving === 0);
    const [stuck, ok] = engine.snapshot().photos;
    assert.equal(stuck.problem, 'problemMeasureTimedOut');
    assert.equal(ok.stage, 'measured');
  } finally {
    globalThis.setTimeout = setTimer;
    engine.dispose();
  }
});
