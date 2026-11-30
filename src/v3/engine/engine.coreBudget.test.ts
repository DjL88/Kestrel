/**
 * The core budget in the running engine (src/core/v3LaneBudget.ts), under Node with stand-in workers: the owner's case of a
 * 16-core machine importing many photos while the person edits and exports. Measure replies are held and let through
 * one at a time, so the check sees the engine at every measure boundary: the measure workers busy plus the pipeline's
 * tasks at once never go over the import lane's 10 threads.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { EditJob, EditReply, MeasureJob, MeasureReply, ThreadsJob } from './protocol';
import type { V3Measures } from '../contract';
import { MAX_PIPELINE_WORKERS } from './pipelineScheduler';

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

interface Readout {
  cores: number; reserve: number; foreground: number; import: number; measuring: number; pipeline: number; pipelineRunning: number;
  toneHelpers: { foreground: number; background: number };
}

test('16 cores, importing while editing and exporting: measuring plus pipeline stay within the import lane\'s 10', async () => {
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
  await settle(() => lanes().import === 10);
  assert.deepEqual([lanes().reserve, lanes().foreground, lanes().import], [2, 4, 10]);

  // Each time a measure starts, the pipeline's tasks at once already leave room for it.
  const over: string[] = [];
  onMeasureSent = () => {
    const now = lanes();
    if (held.length + now.pipeline > now.import) over.push(`${held.length} measuring + ${now.pipeline} pipeline > ${now.import}`);
  };
  let checks = 0;
  for (let measured = 0; measured < PHOTOS; measured += 1) {
    held.shift()!();
    const busy = Math.min(8, PHOTOS - measured - 1);
    await settle(() => engine.snapshot().counts.measured === measured + 1 && held.length === busy);
    await new Promise((resolve) => realSetTimeout(resolve, 5));
    const now = lanes();
    assert.equal(now.measuring, held.length, 'the readout counts the measure workers busy');
    assert.ok(held.length + now.pipeline <= now.import, `after ${measured + 1}: ${held.length} measuring + ${now.pipeline} pipeline > ${now.import}`);
    assert.ok(now.pipelineRunning <= now.pipeline);
    checks += 1;
  }
  assert.equal(checks, PHOTOS);
  assert.deepEqual(over, [], 'never over the import lane as a measure starts');
  onMeasureSent = () => {};
  // The import measured, the pipeline still has work: it gets the measure workers' share back (at most its own cap).
  assert.equal(lanes().pipeline, Math.min(10, MAX_PIPELINE_WORKERS));

  // Tone helpers: 4 foreground threads = the two lanes + 2 helpers, one each while the video export runs.
  const last = (lane: string) => threads.filter((t) => t.lane === lane).at(-1)?.toneHelpers;
  assert.deepEqual(lanes().toneHelpers, { foreground: 1, background: 1 });
  if (threads.some((t) => t.lane === 'foreground')) assert.equal(last('foreground'), 1);
  finishVideo();
  await settle(() => lanes().toneHelpers.background === 0);
  assert.deepEqual(lanes().toneHelpers, { foreground: 2, background: 0 });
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
  await settle(() => lanes().import === 10);
  assert.deepEqual([lanes().reserve, lanes().foreground, lanes().import], [2, 4, 10]);
  held.splice(0).forEach((release) => release());
  engine.dispose();
  delete g.window;
});
