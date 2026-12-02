/**
 * "Edit my best" with one full-size slot: the next pick's develop starts as soon as the edit worker has made this pick's
 * working copy (its full-size picture is gone, progress WORKING_COPY_MADE), not after this pick's whole analyse. Driven
 * under Node with stand-in workers that hold each background analyse until the test lets it finish.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { WORKING_COPY_MADE, type EditJob, type EditReply, type MeasureJob, type MeasureReply } from './protocol';
import type { V3Engine, V3Measures } from '../contract';

/** Background analyses posted to the worker, in order; each is answered when the test calls its `finish`. */
const analyses: { id: string; finish: () => void }[] = [];
/** Whether the stand-in worker reports its working copy (the 'subject' step) when it starts an analyse. */
let reportsWorkingCopy = true;

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  private readonly kind: 'measure' | 'edit';

  constructor(url: URL | string) {
    this.kind = String(url).includes('measureWorker') ? 'measure' : 'edit';
  }

  terminate() { /* nothing running */ }

  private reply(data: EditReply | MeasureReply) {
    setTimeout(() => this.onmessage?.({ data }), 0);
  }

  postMessage(message: EditJob | MeasureJob) {
    if (this.kind === 'measure') {
      const job = message as MeasureJob;
      const measures: V3Measures = {
        peakSharpness: 0.8, focusSharpness: null, exposure: 0.8, clippedHighlights: 0, clippedShadows: 0, noise: 2, separation: 0.5,
        dhash: `${job.name.charCodeAt(0).toString(16).padStart(2, '0')}`.repeat(8), meanLab: [50, 0, 0], score: 80, reasons: [],
      };
      this.reply({ type: 'measured', job: job.job, exif: {}, measures, thumb: new Blob(['t']), width: 64, height: 48 });
      return;
    }
    const job = message as EditJob;
    if (job.type === 'forget' || job.type === 'threads' as string || job.type === 'host' as string) return;
    this.reply({ type: 'started', job: job.job, waitedMs: 0 });
    if (job.type === 'analyse') {
      const auto = { exposure: 1, warmth: 0.4, colour: 0, shadows: 0.3 };
      const common = {
        type: 'analysed' as const, job: job.job, id: job.id, recipe: job.recipe ?? auto, before: new Blob(['b']), after: new Blob(['a']), mask: null,
        pixels: { width: 6000, height: 4000 },
        auto: { recipe: auto, steps: [], verdict: 'improved' as const, reason: null, subject: null, denoise: { global: 0, background: 0, subject: 0 } },
      };
      if (reportsWorkingCopy) this.reply({ type: 'progress', job: job.job, step: 'subject', progress: WORKING_COPY_MADE } as EditReply);
      const finish = () => this.reply(job.handOver
        ? { ...common, working: { buffer: new ArrayBuffer(8), width: 2, height: 1, stage: { buffer: new ArrayBuffer(8), key: 'k' } } }
        : { ...common, bitmap: { close() { /* stand-in */ } } as unknown as ImageBitmap });
      analyses.push({ id: job.id, finish });
    } else if (job.type === 'adopt') {
      this.reply({ type: 'adopted', job: job.job, id: job.id });
    } else {
      this.reply({ type: 'error', job: job.job, message: 'msgEditFailed' });
    }
  }
}

const g = globalThis as unknown as Record<string, unknown>;
g.Worker = FakeWorker;
g.document = { body: { appendChild() {} }, createElement: () => ({ click() {}, remove() {}, style: {} }), hidden: true };
const realSetTimeout = setTimeout;
g.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
  const timer = realSetTimeout(fn, ms, ...rest);
  if ((ms ?? 0) >= 2_000) (timer as unknown as { unref?: () => void }).unref?.();
  return timer;
}) as typeof setTimeout;

/**
 * Longer than the engine's own waits a pick may make before its analyse is sent (OUTLINE_WAIT_MS, 4 s, when the pipeline
 * is still outlining it, as it may be on a busy CI runner): the test checks order, not speed.
 */
const settle = async (until: () => boolean, ms = 15_000) => {
  const start = Date.now();
  while (!until()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(80).fill(name.charCodeAt(0))])], name, { type: 'image/jpeg', lastModified: 1 });

let engine: V3Engine;

test('with one full-size slot, the next pick starts once this pick\'s working copy is made, not after its whole analyse', async (t) => {
  const { createV3Engine } = await import('./engine');
  engine = createV3Engine();
  const names = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg'];
  engine.addFiles(names.map(jpeg));
  await settle(() => engine.snapshot().counts.measured === names.length);
  const byName = (name: string) => engine.snapshot().photos.find((p) => p.name === name)!.id;
  const [a, b, c, d, e] = names.map(byName);
  const status = (id: string) => engine.snapshot().photos.find((p) => p.id === id)!.edit.status;
  assert.equal(engine.developPool()?.size ?? 1, 1, 'one full-size slot (memory unknown under Node)');

  await t.test('the worker reports its working copy: the second pick is under way while the first is still analysed', async () => {
    reportsWorkingCopy = true;
    for (const id of [a, b]) engine.setPicked(id, true);
    engine.editPicks();
    await settle(() => analyses.length === 1);
    await settle(() => analyses.length === 2);
    assert.deepEqual(analyses.map((x) => x.id).sort(), [a, b].sort(), 'both analyses reached the worker before either finished');
    for (const x of analyses.splice(0)) x.finish();
    await settle(() => status(a) === 'ready' && status(b) === 'ready');
  });

  await t.test('no working copy reported yet: the slot stays taken and the next pick waits, as before', async () => {
    reportsWorkingCopy = false;
    for (const id of [c, d, e]) engine.setPicked(id, true);
    engine.editPicks();
    await settle(() => analyses.length === 1);
    await pause(300);
    assert.equal(analyses.length, 1, 'the next pick does not start while this one may still hold a full-size picture');
    // Finishing it lets the slot go: the next pick starts, one at a time.
    analyses.shift()!.finish();
    await settle(() => analyses.length === 1);
    analyses.shift()!.finish();
    await settle(() => analyses.length === 1);
    analyses.shift()!.finish();
    await settle(() => [c, d, e].every((id) => status(id) === 'ready'));
  });

  engine.dispose();
});
