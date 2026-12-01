/**
 * Stop during an export (P0.6): the worker finishes the file it began, but nothing is saved once Stop is pressed, and the
 * job ends as stopped with no file in its receipt. Driven under Node with stand-in workers that hold each export file
 * until the test lets it finish.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { EditJob, EditReply, MeasureJob, MeasureReply } from './protocol';
import type { V3Measures } from '../contract';

const exportsWaiting: (() => void)[] = [];

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  private readonly kind: 'measure' | 'edit';
  private readonly working = new Set<string>();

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
    if (job.type === 'forget') return;
    this.reply({ type: 'started', job: job.job, waitedMs: 0 });
    const bitmap = { close() { /* stand-in */ } } as unknown as ImageBitmap;
    if (job.type === 'analyse') {
      const auto = { exposure: 1, warmth: 0.4, colour: 0 };
      this.working.add(job.id);
      this.reply({
        type: 'analysed', job: job.job, id: job.id, recipe: job.recipe ?? auto, before: new Blob(['b']), after: new Blob(['a']), mask: null,
        pixels: { width: 6000, height: 4000 }, bitmap,
        auto: { recipe: auto, steps: [], verdict: 'improved', reason: null, subject: null, denoise: { global: 0, background: 0, subject: 0 } },
      });
    } else if (job.type === 'render') {
      this.reply(this.working.has(job.id)
        ? { type: 'rendered', job: job.job, id: job.id, bitmap, width: 2, height: 1, ms: 1 }
        : { type: 'missing', job: job.job, id: job.id });
    } else if (job.type === 'encode') {
      this.reply({ type: 'encoded', job: job.job, id: job.id, after: new Blob(['e']) });
    } else if (job.type === 'export') {
      exportsWaiting.push(() => this.reply({ type: 'exported', job: job.job, files: [{ format: 'full', file: new Blob(['x']), width: 10, height: 10, fit: 'whole' }] }));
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

const settle = async (until: () => boolean, ms = 4000) => {
  const start = Date.now();
  while (!until()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(80).fill(name.charCodeAt(0))])], name, { type: 'image/jpeg', lastModified: 1 });

test('Stop while a file is being made: nothing is saved and the job ends stopped', async () => {
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  engine.addFiles([jpeg('a.jpg'), jpeg('b.jpg')]);
  await settle(() => engine.snapshot().counts.measured === 2);
  const [a, b] = engine.snapshot().photos.map((p) => p.id);
  for (const id of [a, b]) engine.editNow(id);
  await settle(() => engine.snapshot().photos.every((p) => p.edit.status === 'ready'));

  const saved: string[] = [];
  const saveTo = { save: async (_blob: Blob, name: string) => { saved.push(name); }, where: null };
  const done = engine.exportPhotos({ photoIds: [a, b], format: 'jpeg', longEdge: null, quality: 0.9, held: [], saveTo }, () => undefined);
  await settle(() => exportsWaiting.length >= 1);
  const job = engine.snapshot().jobs.find((j) => j.kind === 'export' && (j.status === 'running' || j.status === 'paused'))!;
  engine.stopJob(job.id);
  // The worker finishes the file it began after Stop.
  while (exportsWaiting.length) exportsWaiting.shift()!();
  const result = await done;
  assert.deepEqual(saved, [], 'no file is saved after Stop');
  assert.equal(result.files?.length ?? 0, 0);
  await settle(() => engine.snapshot().jobs.find((j) => j.id === job.id)?.status !== 'running');
  const ended = engine.snapshot().jobs.find((j) => j.id === job.id)!;
  assert.equal(ended.status, 'stopped');
  assert.equal(ended.saved, undefined, 'the receipt claims no saved file');
  assert.deepEqual(ended.failed, [], 'a stop is not listed as a failure');
  engine.dispose();
});
