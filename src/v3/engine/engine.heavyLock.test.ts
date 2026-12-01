/**
 * The engine's full-size lock is served by priority (heavyLock.ts), driven under Node with stand-in workers that hold
 * each export file until the test lets it finish. Checks the wiring: an edit for the photo on screen and the 100% view
 * go ahead of the next export file, and an export file goes ahead of a background edit.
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

let engine: V3Engine;

test('the full-size lock serves the photo on screen and 100% ahead of exports, and exports ahead of background edits', async (t) => {
  const { createV3Engine } = await import('./engine');
  engine = createV3Engine();
  const names = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg', 'f.jpg', 'g.jpg', 'h.jpg'];
  engine.addFiles(names.map(jpeg));
  await settle(() => engine.snapshot().counts.measured === names.length);
  const byName = (name: string) => engine.snapshot().photos.find((p) => p.name === name)!.id;
  const [a, b, c, d, e, f, g, h] = names.map(byName);
  const exportsSeen = () => heavy.filter((h) => h.type === 'export').length;
  // An export edits a photo not edited yet before its file (engine.ts developForExport), so the photos exported here are
  // edited first, and the lock order is then seen file by file.
  for (const id of [a, b, c, f]) engine.editNow(id);
  await settle(() => [a, b, c, f].every((id) => engine.snapshot().photos.find((p) => p.id === id)!.edit.status === 'ready'));
  heavy.length = 0;

  const jobId = engine.startExport({ photoIds: [a, b, c], format: 'jpeg', longEdge: null, quality: 0.9, held: [] });
  await settle(() => exportsSeen() === 1);

  await t.test('a focused edit asked for during export file 1 starts before file 2', async () => {
    engine.setFocus(d);
    engine.editNow(d);
    await afterDownloadGap();
    assert.deepEqual(heavy.map((h) => h.type), ['export'], 'a running export file is never pre-empted');
    exportsWaiting.shift()!();
    await settle(() => heavy.length >= 2);
    assert.deepEqual(heavy[1], { type: 'analyse', lane: 'foreground', id: d });
    await settle(() => exportsSeen() === 2);
    await settle(() => engine.snapshot().photos.find((p) => p.id === d)!.edit.status === 'ready');
  });

  await t.test('100% goes ahead of a waiting background edit; the next export file goes ahead of it too', async () => {
    // Export file 2 is running. A background edit for the pick queue starts waiting for the slot...
    engine.setFocus(null);
    engine.setPicked(e, true);
    engine.editPicks();
    await afterDownloadGap();
    const before = heavy.length;
    // ...and then the person opens 100% on the photo on screen.
    const tiles = engine.detailTiles(d, [{ x: 0, y: 0, width: 256, height: 256 }]);
    await afterDownloadGap();
    assert.equal(heavy.length, before, 'nothing starts while export file 2 runs');
    exportsWaiting.shift()!();
    await settle(() => heavy.length > before);
    assert.equal(heavy[before].type, 'detail-open', `100% is served before the background edit (got ${heavy.slice(before).map((h) => h.type).join(', ')})`);
    await tiles;
    // Export file 3 asks for the slot while 100% holds it: it waits, with the background edit.
    await afterDownloadGap();
    assert.equal(heavy.length, before + 1, '100% keeps the slot until it is left');
    engine.cancelDetail(d);
    await settle(() => heavy.length > before + 1);
    assert.equal(heavy[before + 1].type, 'export', `export file 3 is served before the background edit (got ${heavy.slice(before + 1).map((h) => h.type).join(', ')})`);
    exportsWaiting.shift()!();
    await settle(() => engine.snapshot().jobs.find((j) => j.id === jobId)?.status === 'done', 8000);
    await settle(() => heavy.some((h) => h.type === 'analyse' && h.id === e));
    assert.deepEqual(heavy.slice(before + 2).map((h) => h.type), ['analyse']);
  });

  await t.test('a photo asked for now is not passed by two interleaved exports while a background edit waits', async () => {
    const status = (id: string) => engine.snapshot().photos.find((p) => p.id === id)!.edit.status;
    const jobDone = (id: string) => engine.snapshot().jobs.find((j) => j.id === id)?.status === 'done';
    const before = heavy.length;
    // Two saves at once (Share starts each without waiting for the other): export one's first file runs...
    const one = engine.startExport({ photoIds: [a, b], format: 'jpeg', longEdge: null, quality: 0.9, held: [] });
    const two = engine.startExport({ photoIds: [c, f], format: 'jpeg', longEdge: null, quality: 0.9, held: [] });
    await settle(() => heavy.length === before + 1);
    // ...export two's first file waits, and so does a background edit for the pick queue...
    engine.setPicked(g, true);
    engine.editPicks();
    await afterDownloadGap();
    // ...when the person asks for another photo now.
    engine.editNow(h);
    await afterDownloadGap();
    assert.equal(heavy.length, before + 1, 'a running export file is never pre-empted');
    exportsWaiting.shift()!();
    await settle(() => heavy.length > before + 1);
    assert.deepEqual(heavy[before + 1], { type: 'analyse', lane: 'foreground', id: h },
      `the photo asked for now starts before the next export file (got ${heavy.slice(before + 1).map((j) => j.type).join(', ')})`);
    // Both exports and the background edit still finish.
    await settle(() => {
      if (exportsWaiting.length) exportsWaiting.shift()!();
      return jobDone(one) && jobDone(two) && status(g) === 'ready' && status(h) === 'ready';
    }, 10_000);
    assert.equal(heavy.filter((j) => j.type === 'analyse' && j.id === g).length, 1);
  });

  engine.dispose();
});
