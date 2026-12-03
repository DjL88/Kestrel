/**
 * The core budget in the running engine (src/core/v3LaneBudget.ts), under Node with stand-in workers: the owner's case of a
 * 16-core machine importing many photos while the person edits and exports. Measure replies are held and let through
 * one at a time, so the check sees the engine at every measure boundary. Import is last in the one order for all work
 * (src/core/workPriority.ts): once the person edits, the import keeps a quarter (4 of 16 threads); the measures already
 * running are never stopped, no new one starts until they are within that quarter, and the pipeline keeps one task.
 */
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { EditJob, EditReply, MeasureJob, MeasureReply, ThreadsJob } from './protocol';
import type { V3Measures } from '../contract';
import { MAX_PIPELINE_WORKERS, PipelineScheduler, planPool, type PoolPlan } from './pipelineScheduler';

/** Measure jobs sent and not answered yet: the measure workers busy now. */
const held: (() => void)[] = [];
const threads: { lane: string; toneHelpers: number }[] = [];
/** Called as each measure is sent, so the check also sees the engine in the middle of a measure boundary. */
let onMeasureSent: () => void = () => {};

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  private readonly kind: 'measure' | 'edit';
  private readonly lane: string;

  constructor(url: URL | string, options?: { name?: string }) {
    this.kind = String(url).includes('measureWorker') ? 'measure' : 'edit';
    this.lane = options?.name?.replace('inflight-v3-', '') ?? 'measure';
  }

  terminate() { /* stand-in */ }

  postMessage(message: EditJob | ThreadsJob | MeasureJob) {
    if (this.kind === 'measure') {
      const job = message as MeasureJob;
      const measures: V3Measures = {
        peakSharpness: 0.8, focusSharpness: null, exposure: 0.8, clippedHighlights: 0, clippedShadows: 0, noise: 2, separation: 0.5,
        dhash: '0000000000000000', meanLab: [50, 0, 0], score: 80, reasons: [],
      };
      const reply: MeasureReply = { type: 'measured', job: job.job, exif: {}, measures, thumb: new Blob(['t']), width: 64, height: 48 };
      held.push(() => setTimeout(() => this.onmessage?.({ data: reply }), 0));
      onMeasureSent();
      return;
    }
    const job = message as EditJob | ThreadsJob;
    if (job.type === 'threads') { threads.push({ lane: this.lane, toneHelpers: job.toneHelpers }); return; }
    if (job.type === 'forget') return;
    setTimeout(() => this.onmessage?.({ data: { type: 'error', job: job.job, message: 'msgEditFailed' } satisfies EditReply }), 0);
  }
}

const g = globalThis as unknown as Record<string, unknown>;
g.Worker = FakeWorker;
g.document = { body: { appendChild() {} }, createElement: () => ({ click() {}, remove() {}, style: {} }), hidden: true };
Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 16, userAgent: 'node' }, configurable: true });
g.location = { search: '?v3speed=1&v3stubs=1' };
// The pipeline's model stages on stand-ins that take a long time, so its tasks are still waiting or running at each check.
g.__inflightV3ModelStubs = { photos: {}, delayMs: 30_000 };
g.createImageBitmap = async () => ({ width: 64, height: 48, close() {} });
g.fetch = async () => ({ blob: async () => new Blob(['t']) });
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
    await new Promise((resolve) => realSetTimeout(resolve, 5));
  }
};

const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(80).fill(1)])], name, { type: 'image/jpeg', lastModified: 1 });

/** Drive the real engine's resource timer without waiting three seconds between each pressure change. */
async function sampledEngine(t: TestContext, read: () => Promise<number>) {
  let sample!: () => void;
  let scheduler!: PipelineScheduler;
  const replan = PipelineScheduler.prototype.replan;
  t.mock.method(PipelineScheduler.prototype, 'replan', function (this: PipelineScheduler, plan: PoolPlan) {
    scheduler = this;
    replan.call(this, plan);
  });
  const interval = globalThis.setInterval;
  t.mock.method(globalThis, 'setInterval', (callback: () => void, ms?: number) => {
    if (ms !== 3000) return interval(callback, ms);
    sample = callback;
    return interval(() => {}, 60_000); // engine disposal still clears a real timer
  });
  const previousWindow = g.window;
  g.window = { __TAURI_INTERNALS__: { invoke: async (cmd: string) => {
    if (cmd === 'resource_sample') return { cpu: null, availableMemoryBytes: await read(), cores: 16 };
    throw new Error(`no ${cmd} here`);
  } } };
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  t.after(() => { engine.dispose(); if (previousWindow === undefined) delete g.window; else g.window = previousWindow; held.length = 0; });
  await settle(() => !!sample && !!scheduler);
  return { engine, sample: () => sample(), scheduler: () => scheduler };
}

test('native memory resampling replans analysis admission even when the worker count is unchanged', async (t) => {
  let available = 20e9;
  let samples = 0;
  const h = await sampledEngine(t, async () => { samples++; return available; });
  let finish!: () => void;
  h.engine.startTask({ kind: 'video', name: 'Video', total: 1, run: () => new Promise((resolve) => { finish = () => resolve({ failed: [] }); }) });
  await settle(() => !!finish);
  const workers = h.scheduler().pool.workers;
  for (const bytes of [0, 4e9, 12e9]) {
    available = bytes;
    const before = samples;
    h.sample();
    await settle(() => samples > before);
    await new Promise((resolve) => realSetTimeout(resolve, 5));
    assert.equal(h.scheduler().pool.workers, workers);
    assert.deepEqual(h.scheduler().pool, planPool({ cores: 16, workers, freeMemoryMB: bytes / 1024 ** 2 }), 'pressure and recovery reach both queues');
  }
  finish();
});

test('native memory sampling includes analysis-only work but skips an idle engine', async (t) => {
  let samples = 0;
  let available = 20e9;
  const h = await sampledEngine(t, async () => { samples++; return available; });
  h.sample();
  await new Promise((resolve) => realSetTimeout(resolve, 5));
  assert.equal(samples, 1, 'idle engine does not poll');
  h.engine.addFiles([jpeg('analysis-only.jpg')]);
  await settle(() => held.length > 0);
  held.shift()!();
  await settle(() => h.engine.snapshot().counts.measured === 1 && h.scheduler().pending() > 0);
  assert.equal(h.engine.snapshot().photos[0].edit.status, 'none', 'no edit or export is keeping sampling alive');
  available = 0;
  h.sample();
  await new Promise((resolve) => realSetTimeout(resolve, 10));
  assert.equal(samples, 2, 'analysis-only activity still measures changing memory');
  assert.equal(h.scheduler().pool.memoryBudgetMB, 256);
  h.scheduler().cancelAll();
});

test('slow native memory reads do not overlap and late samples cannot replan a disposed engine', async (t) => {
  let samples = 0;
  let answer!: (bytes: number) => void;
  const h = await sampledEngine(t, async () => {
    samples++;
    return samples === 1 ? 20e9 : new Promise<number>((resolve) => { answer = resolve; });
  });
  h.engine.startTask({ kind: 'video', name: 'Video', total: 1, run: () => new Promise(() => {}) });
  h.sample();
  await settle(() => samples === 2);
  h.sample();
  await new Promise((resolve) => realSetTimeout(resolve, 5));
  assert.equal(samples, 2, 'only one bridge request may be in flight');
  const plan = h.scheduler().pool;
  h.engine.dispose();
  answer(0);
  await new Promise((resolve) => realSetTimeout(resolve, 5));
  assert.equal(h.scheduler().pool, plan, 'a late sample cannot change the disposed scheduler');
});

test('a failed native memory read does not block the next sample or discard the previous budget', async (t) => {
  let samples = 0;
  const h = await sampledEngine(t, async () => {
    samples++;
    if (samples === 2) throw new Error('bridge temporarily unavailable');
    return samples === 1 ? 20e9 : 0;
  });
  h.engine.startTask({ kind: 'video', name: 'Video', total: 1, run: () => new Promise(() => {}) });
  const previous = h.scheduler().pool;
  h.sample();
  await settle(() => samples === 2);
  await new Promise((resolve) => realSetTimeout(resolve, 5));
  assert.equal(h.scheduler().pool, previous);
  h.sample();
  await settle(() => h.scheduler().pool.memoryBudgetMB === 256);
  assert.equal(samples, 3, 'sampling recovers after the failed request');
});

interface Readout {
  cores: number; reserve: number; foreground: number; import: number; measuring: number; pipeline: number; pipelineRunning: number;
  toneHelpers: { foreground: number; background: number };
}

test('16 cores, importing while editing and exporting: the import gives way to a quarter, and stays within it', async () => {
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  const lanes = () => (g.__inflightV3 as { lanes: () => Readout }).lanes();
  const PHOTOS = 24;
  engine.addFiles(Array.from({ length: PHOTOS }, (_, i) => jpeg(`p${i}.jpg`)));
  await settle(() => held.length === 8);

  // The person edits a photo and a Share video runs beside the import.
  engine.setFocus(engine.snapshot().photos[0].id);
  let finishVideo: () => void = () => {};
  engine.startTask({ kind: 'video', name: 'Video', total: 1, run: () => new Promise((resolve) => { finishVideo = () => resolve({ failed: [] }); }) });
  await settle(() => lanes().import === 4);
  assert.deepEqual([lanes().reserve, lanes().foreground, lanes().import], [2, 10, 4]);

  // A measure starts only within the import's quarter: never while those already running fill it or more.
  const over: string[] = [];
  onMeasureSent = () => {
    const now = lanes();
    if (held.length > now.import) over.push(`a measure started with ${held.length} measuring in an import lane of ${now.import}`);
  };
  let checks = 0;
  for (let measured = 0; measured < PHOTOS; measured += 1) {
    held.shift()!();
    // The eight started before the edit drain (never stopped); from four, each one done is replaced while photos wait.
    const remaining = PHOTOS - measured - 1;
    const busy = Math.max(Math.min(4, remaining), 8 - measured - 1);
    await settle(() => engine.snapshot().counts.measured === measured + 1 && held.length === busy);
    await new Promise((resolve) => realSetTimeout(resolve, 5));
    const now = lanes();
    assert.equal(now.measuring, held.length, 'the readout counts the measure workers busy');
    if (held.length >= now.import) assert.equal(now.pipeline, 1, `after ${measured + 1}: the pipeline keeps one task`);
    else assert.ok(held.length + now.pipeline <= now.import, `after ${measured + 1}: ${held.length} measuring + ${now.pipeline} pipeline > ${now.import}`);
    assert.ok(now.pipelineRunning <= now.pipeline);
    checks += 1;
  }
  assert.equal(checks, PHOTOS);
  assert.deepEqual(over, [], 'no measure starts beyond the import lane');
  onMeasureSent = () => {};
  // The import measured, the pipeline still has work: it gets the measure workers' share back (at most its own cap).
  assert.equal(lanes().pipeline, Math.min(lanes().import, MAX_PIPELINE_WORKERS));

  // Tone helpers: 10 foreground threads = the two lanes + 8 spare, 3 each (MAX_TONE_HELPERS) while the video export runs.
  const last = (lane: string) => threads.filter((t) => t.lane === lane).at(-1)?.toneHelpers;
  assert.deepEqual(lanes().toneHelpers, { foreground: 3, background: 3 });
  if (threads.some((t) => t.lane === 'foreground')) assert.equal(last('foreground'), 3);
  finishVideo();
  await settle(() => lanes().toneHelpers.background === 0);
  assert.deepEqual(lanes().toneHelpers, { foreground: 3, background: 0 });
  engine.dispose();
});

test('the desktop app\'s own core count is used over the web view\'s capped one', async () => {
  // WebKit, the macOS app's web view, reports 8 on a 16-core Mac; the app itself says 16 (resource_sample.rs).
  Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 8, userAgent: 'Macintosh' }, configurable: true });
  const asked: string[] = [];
  g.window = { __TAURI_INTERNALS__: { invoke: async (cmd: string) => {
    asked.push(cmd);
    if (cmd === 'resource_sample') return { cpu: null, availableMemoryBytes: 16 * 1024 ** 3, cores: 16 };
    throw new Error(`no ${cmd} here`);
  } } };
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  const lanes = () => (g.__inflightV3 as { lanes: () => Readout }).lanes();
  await settle(() => lanes().cores === 16);
  assert.ok(asked.includes('resource_sample'));
  engine.addFiles([jpeg('mac.jpg')]);
  engine.setFocus(engine.snapshot().photos[0].id);
  await settle(() => lanes().import === 4);
  assert.deepEqual([lanes().reserve, lanes().foreground, lanes().import], [2, 10, 4]);
  held.splice(0).forEach((release) => release());
  engine.dispose();
  delete g.window;
});

test('desktop: available memory is measured again while work runs, and the develop pool follows it (80 % at most)', async () => {
  // 16 cores, the desktop app (native develops: at most 2 at once on 12+ cores); another app later takes most of the
  // memory: the pool drops to one develop at a time (slower, never out of memory), then grows again when it is back.
  Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 16, userAgent: 'Macintosh' }, configurable: true });
  let available = 20e9;
  let samples = 0;
  g.window = { __TAURI_INTERNALS__: { invoke: async (cmd: string) => {
    if (cmd === 'resource_sample') { samples += 1; return { cpu: null, availableMemoryBytes: available, cores: 16 }; }
    throw new Error(`no ${cmd} here`);
  } } };
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  // A save running (nothing importing): the edit/export lane has the cores, so memory decides.
  let finish!: () => void;
  engine.startTask({ kind: 'video', name: 'Video', total: 1, run: () => new Promise((resolve) => { finish = () => resolve({ failed: [] }); }) });
  await settle(() => (engine.developPool()?.size ?? 0) >= 2);
  assert.equal(engine.developPool()?.memoryFrom, 'measured');
  const before = samples;
  available = 4e9; // 80 % of 4 GB is less than one more develop (about 3.54 GB)
  await settle(() => engine.developPool()?.size === 1, 8000);
  assert.ok(samples > before, 'measured again while the save runs');
  available = 12e9; // memory comes back
  await settle(() => engine.developPool()?.size === 2, 8000);
  finish();
  engine.dispose();
  delete g.window;
});
