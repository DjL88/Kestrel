/**
 * The develop pool (src/core/v3LaneBudget.ts developPoolSize): on a 4-core machine that says it has 8 GB, the engine
 * runs two full-size jobs side by side (two decoder workers, two lock slots). Driven under Node with stand-in workers
 * that hold each export file until the test lets it finish (the same stand-ins as engine.heavyLock.test.ts). Checks:
 * two export files run at once, the files are still saved and reported in the order asked for, and the photo on screen
 * takes the first slot that comes free.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { EditJob, EditReply, MeasureJob, MeasureReply } from './protocol';
import type { V3Engine, V3Measures } from '../contract';

/** The full-size jobs the edit workers were given, in the order they reached a worker. */
const heavy: { type: string; lane: string; id?: string }[] = [];
const exportsWaiting: (() => void)[] = [];

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  private readonly kind: 'measure' | 'edit';
  private readonly lane: string;
  private readonly working = new Set<string>();

  constructor(url: URL | string, options?: { name?: string }) {
    this.kind = String(url).includes('measureWorker') ? 'measure' : 'edit';
    this.lane = options?.name?.replace('inflight-v3-', '') ?? 'measure';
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
    if (job.type === 'analyse' || job.type === 'export' || job.type === 'detail-open') {
      heavy.push({ type: job.type, lane: this.lane, ...('id' in job ? { id: job.id } : {}) });
    }
    this.reply({ type: 'started', job: job.job, waitedMs: 0 });
    const bitmap = { close() { /* stand-in */ } } as unknown as ImageBitmap;
    if (job.type === 'analyse') {
      const auto = { exposure: 1, warmth: 0.4, colour: 0, shadows: 0.3, denoiseOwn: 0.5 };
      const common = {
        type: 'analysed' as const, job: job.job, id: job.id, recipe: job.recipe ?? auto, before: new Blob(['b']), after: new Blob(['a']), mask: null,
        pixels: { width: 6000, height: 4000 },
        auto: { recipe: auto, steps: [], verdict: 'improved' as const, reason: null, subject: null, denoise: { global: 0.5, background: 0, subject: 0 } },
      };
      if (job.handOver) this.reply({ ...common, working: { buffer: new ArrayBuffer(8), width: 2, height: 1, stage: { buffer: new ArrayBuffer(8), key: 'k' } } });
      else { this.working.add(job.id); this.reply({ ...common, bitmap }); }
    } else if (job.type === 'adopt') {
      this.working.add(job.id);
      this.reply({ type: 'adopted', job: job.job, id: job.id });
    } else if (job.type === 'render') {
      this.reply(this.working.has(job.id)
        ? { type: 'rendered', job: job.job, id: job.id, bitmap, width: 2, height: 1, ms: 1 }
        : { type: 'missing', job: job.job, id: job.id });
    } else if (job.type === 'encode') {
      this.reply({ type: 'encoded', job: job.job, id: job.id, after: new Blob(['e']) });
    } else if (job.type === 'export') {
      // Held until the test lets this file finish.
      exportsWaiting.push(() => this.reply({ type: 'exported', job: job.job, files: [{ format: 'full', file: new Blob(['x']), width: 10, height: 10, fit: 'whole' }] }));
    } else if (job.type === 'detail-open') {
      this.reply({ type: 'detail-ready', job: job.job, id: job.id, width: 6000, height: 4000, ms: 1 });
    } else if (job.type === 'tile') {
      this.reply({ type: 'tiles', job: job.job, id: job.id, tiles: [], ms: 1 });
    } else {
      this.reply({ type: 'error', job: job.job, message: 'msgEditFailed' });
    }
  }
}

const g = globalThis as unknown as Record<string, unknown>;
// A 4-core machine whose browser says 32 GB (not Chromium, which stops at 8): two develops fit (v3LaneBudget.test.ts).
Object.defineProperty(globalThis.navigator, 'hardwareConcurrency', { value: 4, configurable: true });
Object.defineProperty(globalThis.navigator, 'deviceMemory', { value: 32, configurable: true });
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
/** Longer than the gap between two export files' downloads (export.ts DOWNLOAD_GAP_MS), so file 2 is waiting. */
const afterDownloadGap = () => new Promise((resolve) => setTimeout(resolve, 600));

const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(80).fill(name.charCodeAt(0))])], name, { type: 'image/jpeg', lastModified: 1 });

test('two export files develop side by side on 4 cores and 32 GB; files are saved in the order asked for', async () => {
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  const names = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'];
  engine.addFiles(names.map(jpeg));
  await settle(() => engine.snapshot().counts.measured === names.length);
  const byName = (name: string) => engine.snapshot().photos.find((p) => p.name === name)!.id;
  const [a, b, c, d] = names.map(byName);
  for (const id of [a, b, c]) engine.editNow(id);
  await settle(() => [a, b, c].every((id) => engine.snapshot().photos.find((p) => p.id === id)!.edit.status === 'ready'));
  heavy.length = 0;

  const progress: string[][] = [];
  const done = engine.exportPhotos({ photoIds: [a, b, c], format: 'jpeg', longEdge: null, quality: 0.9, held: [] },
    (p) => { progress.push((p.files ?? []).map((f) => f.id)); });
  await settle(() => heavy.filter((h) => h.type === 'export').length === 2);
  await afterDownloadGap();
  assert.equal(heavy.filter((h) => h.type === 'export').length, 2, 'two files at once, not three: the pool is two');

  // The photo on screen asks while both slots are taken: it never pre-empts, and takes the first slot that comes free.
  engine.setFocus(d);
  engine.editNow(d);
  await afterDownloadGap();
  assert.equal(heavy.length, 2);
  // File b finishes first; it is not saved before a.
  exportsWaiting.splice(1, 1)[0]();
  await settle(() => heavy.length === 3);
  assert.deepEqual(heavy[2], { type: 'analyse', lane: 'foreground', id: d }, 'the photo on screen goes before export file c');
  await afterDownloadGap();
  assert.ok(progress.every((files) => files.length === 0), 'nothing saved before file a');
  exportsWaiting.shift()!();
  await settle(() => heavy.filter((h) => h.type === 'export').length === 3);
  exportsWaiting.shift()!();
  const result = await done;
  assert.deepEqual((result.files ?? []).map((f) => f.id), [a, b, c], 'saved and reported in the order asked for');
  assert.deepEqual(result.failed, []);
  engine.dispose();
});
