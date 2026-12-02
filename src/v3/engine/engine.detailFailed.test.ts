/**
 * Full detail that fails (2 Dec 2026: a 100% stage timed out after 240 s) must not stop "Editing your best": the person
 * may stay zoomed in on the review picture, and the batch used to wait behind that photo for ever (stopped at 8 of 20).
 * Driven under Node with stand-in workers whose 100% stage fails as a timed-out one does.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { EditJob, EditReply, MeasureJob, MeasureReply } from './protocol';
import type { V3Engine, V3Measures } from '../contract';

const sent: string[] = [];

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
    if (!('job' in job)) return;
    sent.push(job.type);
    this.reply({ type: 'started', job: job.job, waitedMs: 0 });
    if (job.type === 'analyse') {
      const auto = { exposure: 1, warmth: 0.4, colour: 0, shadows: 0.3 };
      const common = {
        type: 'analysed' as const, job: job.job, id: job.id, recipe: job.recipe ?? auto, before: new Blob(['b']), after: new Blob(['a']), mask: null,
        pixels: { width: 6000, height: 4000 },
        auto: { recipe: auto, steps: [], verdict: 'improved' as const, reason: null, subject: null, denoise: { global: 0, background: 0, subject: 0 } },
      };
      this.reply(job.handOver
        ? { ...common, working: { buffer: new ArrayBuffer(8), width: 2, height: 1, stage: { buffer: new ArrayBuffer(8), key: 'k' } } }
        : { ...common, bitmap: { close() { /* stand-in */ } } as unknown as ImageBitmap });
    } else if (job.type === 'adopt') {
      this.reply({ type: 'adopted', job: job.job, id: job.id });
    } else if (job.type === 'detail-open') {
      // The 100% stage fails as a timed-out one does.
      this.reply({ type: 'error', job: job.job, message: 'msgEditTimedOut' });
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

const settle = async (until: () => boolean, ms = 15_000) => {
  const start = Date.now();
  while (!until()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(80).fill(name.charCodeAt(0))])], name, { type: 'image/jpeg', lastModified: 1 });

let engine: V3Engine;

test('a photo whose full detail failed, still zoomed in: "Editing your best" carries on', async () => {
  const { createV3Engine } = await import('./engine');
  engine = createV3Engine();
  const names = ['a.jpg', 'b.jpg', 'c.jpg'];
  engine.addFiles(names.map(jpeg));
  await settle(() => engine.snapshot().counts.measured === names.length);
  const byName = (name: string) => engine.snapshot().photos.find((p) => p.name === name)!.id;
  const [a, b, c] = names.map(byName);
  const status = (id: string) => engine.snapshot().photos.find((p) => p.id === id)!.edit.status;
  // The person opens c, waits for its picture, and zooms in to 100%: its full detail fails.
  engine.setFocus(c);
  engine.editNow(c);
  await settle(() => status(c) === 'ready');
  const tiles = await engine.detailTiles(c, [{ x: 0, y: 0, width: 512, height: 512 }]);
  assert.deepEqual(tiles, [], 'no tiles: the full detail failed');
  assert.ok(sent.includes('detail-open'));
  // Still zoomed in (no cancelDetail): the picks are edited all the same.
  for (const id of [a, b]) engine.setPicked(id, true);
  engine.editPicks();
  await settle(() => status(a) === 'ready' && status(b) === 'ready');
  engine.dispose();
});
