/**
 * The engine's two lanes, driven under Node with stand-in workers that speak the real protocol (protocol.ts). Checks the
 * wiring the pure scheduler tests cannot: the background lane's working copy is adopted by the foreground lane (no
 * second develop), renders go to the foreground lane only, exact renders arrive as bitmaps, Auto parts survive
 * Strength, the base frame reaches the export, and jobs (import, editing your best, export) live in the snapshot.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { EditHostMessage, EditJob, EditReply, MeasureJob, MeasureReply, ThreadsJob } from './protocol';
import type { V3Engine, V3Measures } from '../contract';
import { coreBudget, toneHelpersFor } from '../../core/v3LaneBudget';

type Sent = { lane: string; job: EditJob | ThreadsJob };
/** Measure workers alive at once, at most. */
let measureAlive = 0;
let measureMost = 0;
const sent: Sent[] = [];
/** What each edit worker was told about its host before any job (EditHostMessage), by lane. */
const hosts: { lane: string; message: EditHostMessage; before: number }[] = [];
/** The tone helpers each edit lane was told to use (ThreadsJob, not a job), with how many jobs that lane had been sent. */
const threads: { lane: string; toneHelpers: number; before: number }[] = [];
/** Photos whose working copy the stand-in foreground lane has let go (as the real one does past KEEP_WORKING). */
const evicted = new Set<string>();
/** While set, the stand-in foreground lane holds render replies here (a render still in flight) until they are let go. */
let finishTiles: (() => void) | null = null;
let closedLateTiles = 0;
let heldRenders: (() => void)[] | null = null;
const letRendersGo = () => { const held = heldRenders ?? []; heldRenders = null; for (const send of held) send(); };

/** A stand-in edit or measure worker: answers each job at once with the protocol's replies. */
class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  private readonly kind: 'measure' | 'edit';
  private readonly lane: string;
  private readonly working = new Set<string>();
  private readonly detail = new Set<string>();

  constructor(url: URL | string, options?: { name?: string }) {
    this.kind = String(url).includes('measureWorker') ? 'measure' : 'edit';
    this.lane = options?.name?.replace('inflight-v3-', '') ?? 'measure';
    if (this.kind === 'measure') measureMost = Math.max(measureMost, (measureAlive += 1));
  }

  terminate() { if (this.kind === 'measure') measureAlive -= 1; }

  private reply(data: EditReply | MeasureReply) {
    setTimeout(() => this.onmessage?.({ data }), 0);
  }

  postMessage(message: EditJob | ThreadsJob | MeasureJob | EditHostMessage) {
    if (message.type === 'host') { hosts.push({ lane: this.lane, message, before: sent.filter((s) => s.lane === this.lane).length }); return; }
    if (this.kind === 'measure') {
      const job = message as MeasureJob;
      const measures: V3Measures = {
        peakSharpness: 0.8, focusSharpness: null, exposure: 0.8, clippedHighlights: 0, clippedShadows: 0, noise: 2, separation: 0.5,
        dhash: job.name === 'b.jpg' ? 'ffffffffffffffff' : '0000000000000000', meanLab: [50, 0, 0], score: job.name === 'b.jpg' ? 70 : 80, reasons: [],
      };
      this.reply({ type: 'measured', job: job.job, exif: job.name === 'b.jpg' ? { cameraRating: 4 } : {}, measures, thumb: new Blob(['t']), width: 64, height: 48 });
      return;
    }
    if (message.type === 'threads') { threads.push({ lane: this.lane, toneHelpers: message.toneHelpers, before: sent.filter((s) => s.lane === this.lane).length }); return; }
    const job = message as EditJob;
    sent.push({ lane: this.lane, job });
    if (job.type === 'forget') { if (job.detailOnly) { if (job.id) this.detail.delete(job.id); else this.detail.clear(); } return; }
    this.reply({ type: 'started', job: job.job, waitedMs: 0 });
    const bitmap = { close() { /* stand-in */ } } as unknown as ImageBitmap;
    if (job.type === 'analyse') {
      const auto = { exposure: 1, warmth: 0.4, colour: 0, shadows: 0.3, denoiseOwn: 0.5 };
      const common = {
        type: 'analysed' as const, job: job.job, id: job.id, recipe: job.recipe ?? (job.strength === 0 ? { exposure: 0, warmth: 0, colour: 0 } : auto), before: new Blob(['b']), after: new Blob(['a']), mask: null,
        pixels: { width: 6000, height: 4000 },
        auto: { recipe: auto, steps: [], verdict: 'improved' as const, reason: null, subject: null, denoise: { global: 0.5, background: 0, subject: 0 } },
      };
      if (job.handOver) this.reply({ ...common, working: { buffer: new ArrayBuffer(8), width: 2, height: 1, stage: { buffer: new ArrayBuffer(8), key: 'k' } } });
      else { this.working.add(job.id); this.reply({ ...common, bitmap }); }
    } else if (job.type === 'adopt') {
      this.working.add(job.id);
      this.reply({ type: 'adopted', job: job.job, id: job.id });
    } else if (job.type === 'render') {
      const send = () => this.reply(this.working.has(job.id) && !evicted.has(job.id)
        ? { type: 'rendered', job: job.job, id: job.id, bitmap, width: 2, height: 1, ms: 1 }
        : { type: 'missing', job: job.job, id: job.id });
      if (heldRenders) heldRenders.push(send); else send();
    } else if (job.type === 'encode') {
      this.reply({ type: 'encoded', job: job.job, id: job.id, after: new Blob(['e']) });
    } else if (job.type === 'export') {
      this.reply({ type: 'progress', job: job.job, step: 'encoding', progress: 0.5 } as EditReply);
      this.reply({ type: 'exported', job: job.job, files: [{ format: 'full', file: new Blob(['x']), width: 10, height: 10, fit: 'whole' }] });
    } else if (job.type === 'detail-open') {
      // A restage (no source) needs the kept full develop; this stand-in keeps one per photo it opened.
      if (job.source) this.detail.add(job.id);
      this.reply(this.detail.has(job.id)
        ? { type: 'detail-ready', job: job.job, id: job.id, width: 6000, height: 4000, ms: 1 }
        : { type: 'missing', job: job.job, id: job.id });
    } else if (job.type === 'tile') {
      if (job.stream && this.detail.has(job.id)) {
        this.reply({ type: 'tile-part', job: job.job, id: job.id, rect: job.rects[0], bitmap });
        finishTiles = () => {
          finishTiles = null;
          const lateBitmap = { close() { closedLateTiles++; } } as unknown as ImageBitmap;
          this.reply({ type: 'tile-part', job: job.job, id: job.id, rect: job.rects[1], bitmap: lateBitmap });
          this.reply({ type: 'tiles', job: job.job, id: job.id, tiles: [], ms: 1 });
        };
        return;
      }
      this.reply(this.detail.has(job.id)
        ? { type: 'tiles', job: job.job, id: job.id, tiles: job.rects.map((rect) => ({ rect, bitmap })), ms: 1 }
        : { type: 'missing', job: job.job, id: job.id });
    } else {
      this.reply({ type: 'error', job: job.job, message: 'msgEditFailed' });
    }
  }
}

const g = globalThis as unknown as Record<string, unknown>;
g.Worker = FakeWorker;
// Downloads in a page use an <a download> link; under Node there is no document, so the export's save is a no-op.
g.document = { body: { appendChild() {} }, createElement: () => ({ click() {}, remove() {}, style: {} }), hidden: true };
// Long safety timers (a download's 60 s URL release, time limits) must not keep the test process alive after it ends.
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

const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(80).fill(1)])], name, { type: 'image/jpeg', lastModified: 1 });

let engine: V3Engine;

test('the engine lanes, end to end with stand-in workers', async (t) => {
  const { createV3Engine } = await import('./engine');
  // The speed flag: the lanes' marks and readout (window.__inflightV3.lanes) are on only with it.
  g.location = { search: '?v3speed=1' };
  engine = createV3Engine();
  engine.addFiles([jpeg('a.jpg'), jpeg('b.jpg')]);
  await settle(() => engine.snapshot().counts.measured === 2);

  await t.test('an import is a job with a receipt; originals are said untouched', async () => {
    await settle(() => engine.snapshot().jobs.some((job) => job.kind === 'import' && job.status === 'done'));
    const job = engine.snapshot().jobs.find((j) => j.kind === 'import')!;
    assert.equal(job.done, 2);
    assert.equal(job.originalsUntouched, true);
  });

  await t.test('a camera rating counts as Your choice for the picks, never as a decision', () => {
    const b = engine.snapshot().photos.find((p) => p.name === 'b.jpg')!;
    assert.equal(b.exif.cameraRating, 4);
    const summary = engine.pick({ count: 1, spreadBursts: true, spreadScenes: true });
    assert.equal(summary.personFirst, 1);
    const after = engine.snapshot().photos;
    assert.equal(after.find((p) => p.name === 'b.jpg')!.picked, true, 'the camera-rated photo goes in first despite a lower score');
    assert.ok(after.every((p) => p.decision === null), 'no decision was set');
    assert.equal(after.find((p) => p.name === 'b.jpg')!.rating, 0, 'the person\'s own stars are untouched');
    engine.pick({ count: 2, spreadBursts: true, spreadScenes: true });
  });

  const [a, b] = engine.snapshot().photos.map((p) => p.id);

  // "Exact" always means the exact picture is on screen: never said while no exact picture has landed.
  const saidExactTooSoon: string[] = [];
  const stopWatching = engine.subscribe(() => {
    for (const p of engine.snapshot().photos) if (p.edit.renderState === 'exact' && !p.edit.exactSeq) saidExactTooSoon.push(p.id);
  });

  await t.test('picks are analysed in the background lane and adopted by the foreground lane: developed once each', async () => {
    const developsBefore = sent.length;
    engine.editPicks();
    await settle(() => engine.snapshot().photos.every((p) => p.edit.status === 'ready'));
    const analyses = sent.slice(developsBefore).filter((s) => s.job.type === 'analyse');
    assert.deepEqual(analyses.map((s) => s.lane), ['background', 'background']);
    await settle(() => sent.filter((s) => s.job.type === 'adopt').length === 2);
    assert.ok(sent.filter((s) => s.job.type === 'adopt').every((s) => s.lane === 'foreground'));
    await settle(() => engine.snapshot().jobs.some((job) => job.kind === 'edit-best' && job.status === 'done'));
    // In a browser a worker can start its own helpers, and each edit worker is told so before its first job.
    assert.deepEqual(hosts.map((h) => [h.lane, h.message.nestedWorkers, h.before]).sort(), [['background', true, 0], ['foreground', true, 0]]);
  });

  await t.test('a background pick (a JPEG, no bitmap) reads Preview, never Exact', () => {
    for (const p of engine.snapshot().photos) {
      assert.equal(p.edit.exactSeq, 0);
      assert.equal(p.edit.renderState, 'preview');
      assert.equal(engine.exactBitmap(p.id), null);
    }
    assert.deepEqual(saidExactTooSoon, []);
  });

  await t.test('opening an evicted background pick keeps its JPEG: no develop, no second render', async () => {
    evicted.add(a);
    const before = sent.length;
    const afterUrl = engine.snapshot().photos.find((p) => p.id === a)!.edit.afterUrl;
    engine.setFocus(a);
    await settle(() => sent.slice(before).some((s) => s.job.type === 'render'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const jobs = sent.slice(before).map((s) => s.job);
    assert.deepEqual(jobs.map((j) => j.type), ['render'], 'one render only, and no develop after "missing"');
    assert.equal((jobs[0] as { ifResident?: boolean }).ifResident, true);
    const photo = engine.snapshot().photos.find((p) => p.id === a)!;
    assert.equal(photo.edit.status, 'ready');
    assert.equal(photo.edit.renderState, 'preview');
    assert.equal(photo.edit.afterUrl, afterUrl, 'the JPEG stays');
    assert.equal(photo.edit.message, null);
    engine.setFocus(null);
    evicted.delete(a);
  });

  await t.test('opening a resident background pick renders it exactly once: lossless, then Exact', async () => {
    const before = sent.length;
    engine.setFocus(b);
    await settle(() => (engine.snapshot().photos.find((p) => p.id === b)!.edit.exactSeq ?? 0) >= 1);
    const photo = engine.snapshot().photos.find((p) => p.id === b)!;
    assert.equal(photo.edit.renderState, 'exact');
    assert.ok(engine.exactBitmap(b));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const renders = sent.slice(before).filter((s) => s.job.type === 'render');
    assert.equal(renders.length, 1);
    assert.equal(renders[0].lane, 'foreground');
    assert.equal(sent.slice(before).filter((s) => s.job.type === 'analyse').length, 0, 'no develop');
    engine.setFocus(b); // already exact: nothing more to do
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(sent.slice(before).filter((s) => s.job.type === 'render').length, 1);
    const afterUrl = photo.edit.afterUrl;
    engine.setFocus(null);
    // No bitmap is kept for a background pick once it leaves the screen: its JPEG shows the same recipe.
    const left = engine.snapshot().photos.find((p) => p.id === b)!;
    assert.equal(engine.exactBitmap(b), null, 'the upgrade bitmap is let go when focus leaves');
    assert.equal(left.edit.renderState, 'preview');
    assert.equal(left.edit.afterUrl, afterUrl, 'the JPEG stays');
    assert.deepEqual(saidExactTooSoon, []);
  });

  await t.test('browsing past background picks: no render until focus settles, and a late reply is let go', async () => {
    const { UPGRADE_SETTLE_MS } = await import('./engine');
    const rendersFor = (id: string, from: number) => sent.slice(from).filter((s) => s.job.type === 'render' && (s.job as { id: string }).id === id);
    const before = sent.length;
    // Passing through a on the way to b: a is never rendered.
    engine.setFocus(a);
    await new Promise((resolve) => setTimeout(resolve, 45));
    heldRenders = [];
    engine.setFocus(b);
    await settle(() => rendersFor(b, before).length === 1);
    assert.equal(rendersFor(a, before).length, 0, 'a photo only passed through gets no render');
    // b's render is in flight when focus moves on to a: a waits for it, and b's late picture is not kept.
    engine.setFocus(a);
    await new Promise((resolve) => setTimeout(resolve, UPGRADE_SETTLE_MS + 60));
    assert.equal(rendersFor(a, before).length, 0, 'one upgrade at a time');
    letRendersGo();
    await settle(() => (engine.snapshot().photos.find((p) => p.id === a)!.edit.renderState === 'exact'));
    assert.equal(engine.exactBitmap(b), null, 'the reply that landed after focus moved was let go');
    assert.equal(engine.snapshot().photos.find((p) => p.id === b)!.edit.renderState, 'preview');
    assert.ok(engine.exactBitmap(a));
    assert.equal(rendersFor(a, before).length, 1);
    assert.equal(sent.slice(before).filter((s) => s.job.type === 'analyse').length, 0, 'no develop');
    engine.setFocus(null);
    assert.equal(engine.exactBitmap(a), null);
    assert.deepEqual(saidExactTooSoon, []);
  });

  await t.test('the lanes follow the core budget: tone helpers sent to each edit lane before its jobs, changes marked', async () => {
    const cores = (globalThis as unknown as { navigator?: Navigator }).navigator?.hardwareConcurrency;
    const lanesUsed = [...new Set(sent.map((s) => s.lane))];
    for (const lane of lanesUsed) {
      const first = threads.find((s) => s.lane === lane);
      assert.equal(first?.before, 0, `${lane}: told its helpers before any job`);
    }
    // Every number sent is one the budget gives for some mix of work on this machine.
    const possible = new Set([false, true].flatMap((importing) => [false, true].flatMap((editing) => [false, true].flatMap((exporting) =>
      [false, true].flatMap((rendering) => (['foreground', 'background'] as const).map((lane) =>
        toneHelpersFor(coreBudget({ cores, activity: { importing, editing, exporting } }), lane, exporting, rendering)))))));
    for (const s of threads) assert.ok(possible.has(s.toneHelpers), `${s.toneHelpers} helpers`);
    type LaneMark = { reserve: number; cores: number; import: number };
    const lastMark = () => ((globalThis as unknown as { performance: Performance }).performance.getEntriesByName('v3:lanes') as PerformanceMark[])
      .at(-1)?.detail as LaneMark | undefined;
    const last = lastMark();
    assert.ok(last, 'a budget change is marked');
    assert.equal(last.reserve, last.cores >= 8 ? 2 : 1);
    // Two photos: never more measure workers than photos or than the budget's import lane allows.
    assert.ok(measureMost >= 1 && measureMost <= 2);
    // Once the import lane shrinks below them (the import done, the picks being edited), idle measure workers are let
    // go, down to one; none is stopped while it measures.
    await settle(() => measureAlive === 1);
    // The readout for a real machine: the budget's own numbers, the live pool sizes and what is running.
    const readout = (g.__inflightV3 as { lanes: () => Record<string, unknown> }).lanes();
    for (const key of ['cores', 'reserve', 'foreground', 'import', 'measure', 'measureWorkers', 'measuring', 'pipeline', 'pipelineRunning', 'toneHelpers', 'activity']) {
      assert.ok(key in readout, key);
    }
    const budgetNow = readout as unknown as Parameters<typeof toneHelpersFor>[0];
    const { backgroundBusy, rendering } = readout as { backgroundBusy: boolean; rendering: boolean };
    assert.deepEqual(readout.toneHelpers, {
      foreground: toneHelpersFor(budgetNow, 'foreground', backgroundBusy, rendering), background: toneHelpersFor(budgetNow, 'background', backgroundBusy, rendering),
    });
  });

  await t.test('a change renders in the foreground lane from the adopted copy: an exact bitmap, no second develop', async () => {
    const analysesBefore = sent.filter((s) => s.job.type === 'analyse').length;
    engine.updateRecipe(a, { contrast: 0.3 });
    assert.equal(engine.snapshot().photos.find((p) => p.id === a)!.edit.renderState, 'preview');
    await settle(() => engine.snapshot().photos.find((p) => p.id === a)!.edit.renderState === 'exact');
    assert.ok(engine.exactBitmap(a));
    const renders = sent.filter((s) => s.job.type === 'render');
    assert.ok(renders.length >= 1 && renders.every((s) => s.lane === 'foreground'));
    assert.equal(sent.filter((s) => s.job.type === 'analyse').length, analysesBefore, 'no second develop');
    const develops = (globalThis as unknown as { performance: Performance }).performance.getEntriesByName('v3:develop', 'mark').length;
    assert.equal(develops, 2, 'two photos, two develops in all');
  });

  await t.test('a switched-off Auto part survives a Strength change and is one Undo step', () => {
    engine.setAutoPart(a, 'cast', false);
    let photo = engine.snapshot().photos.find((p) => p.id === a)!;
    assert.equal(photo.edit.recipe!.warmth, 0);
    assert.deepEqual(photo.edit.autoParts!.find((p) => p.part === 'cast'), { part: 'cast', on: false });
    engine.setStrength(a, 0.5);
    photo = engine.snapshot().photos.find((p) => p.id === a)!;
    assert.equal(photo.edit.recipe!.warmth, 0, 'Strength did not bring the part back');
    assert.equal(photo.edit.recipe!.contrast, 0.3, 'the hand change stayed on top');
    engine.undo(a); // strength
    engine.undo(a); // the part switch
    photo = engine.snapshot().photos.find((p) => p.id === a)!;
    assert.equal(photo.edit.recipe!.warmth, 0.4);
  });

  await t.test('the base frame reaches the export, and the export is a job with a receipt', async () => {
    engine.setFraming(b, { ratio: 0.8, turns: 0, straighten: 0, x: 0.5, y: 0.5 });
    assert.equal(engine.snapshot().photos.find((p) => p.id === b)!.edit.framing!.ratio, 0.8);
    const jobId = engine.startExport({ photoIds: [b], format: 'jpeg', longEdge: null, quality: 0.9, held: [a], name: 'Ceremony' });
    await settle(() => engine.snapshot().jobs.find((j) => j.id === jobId)?.status === 'done', 8000);
    const exportJob = sent.find((s) => s.job.type === 'export')!;
    assert.equal(exportJob.lane, 'background');
    assert.deepEqual((exportJob.job as { framing?: unknown }).framing, { ratio: 0.8, turns: 0, straighten: 0, x: 0.5, y: 0.5 });
    const job = engine.snapshot().jobs.find((j) => j.id === jobId)!;
    assert.equal(job.name, 'Ceremony');
    assert.equal(job.files.length, 1);
    assert.equal(job.step ?? null, null, 'a finished job has no step left');
    assert.deepEqual(job.held.map((h) => h.id), [a]);
    engine.markJobsSeen();
    assert.ok(engine.snapshot().jobs.every((j) => j.seen || j.status === 'running'));
    engine.dismissJob(jobId);
    assert.equal(engine.snapshot().jobs.some((j) => j.id === jobId), false);
  });

  await t.test('Before at full detail is the same develop finished with no edit: tiles ask for the unedited recipe, with no second open', async () => {
    const opens = () => sent.filter((s) => s.job.type === 'detail-open').length;
    const rect = { x: 0, y: 0, width: 512, height: 512 };
    assert.equal((await engine.detailTiles(a, [rect])).length, 1);
    const before = opens();
    assert.equal((await engine.detailTiles(a, [rect], 1, undefined, { unedited: true })).length, 1);
    const tile = sent.filter((s) => s.job.type === 'tile').at(-1)!.job as { recipe: { exposure?: number } };
    assert.equal(tile.recipe.exposure ?? 0, 0, 'the unedited recipe');
    assert.equal(opens(), before, 'the same stage serves Before: no new open');
    engine.cancelDetail(a);
  });

  await t.test('full detail on a device that does not say it has room: let go on zoom-out, as before', async () => {
    const opens = () => sent.filter((s) => s.job.type === 'detail-open').length;
    const before = opens();
    const rect = { x: 0, y: 0, width: 512, height: 512 };
    assert.equal((await engine.detailTiles(a, [rect])).length, 1);
    engine.cancelDetail(a);
    assert.equal((await engine.detailTiles(a, [rect])).length, 1);
    assert.equal(opens() - before, 2, 'no navigator.deviceMemory (Safari, Firefox, iOS): unknown is not room');
    const open = sent.filter((s) => s.job.type === 'detail-open').at(-1)!.job as { keepSource?: boolean };
    assert.equal(open.keepSource, false, 'no unstaged copy kept beside the stage');
    engine.cancelDetail(a);
  });

  await t.test('a single detail job streams its first bitmap, then closes a tile arriving after cancellation', async () => {
    const start = sent.length;
    const first = { x: 512, y: 0, width: 512, height: 512 };
    const second = { ...first, x: 0 };
    const got: typeof first[] = [];
    let finished = false;
    const pending = engine.detailTiles(a, [first, second], 1, ({ rect, bitmap }) => {
      got.push(rect);
      bitmap.close();
    }).then((result) => { finished = true; return result; });
    await settle(() => got.length === 1);
    assert.equal(finished, false);
    const jobs = sent.slice(start).map(({ job }) => job);
    assert.equal(jobs.filter((job) => job.type === 'detail-open').length, 1);
    assert.equal(jobs.filter((job) => job.type === 'tile').length, 1);
    assert.deepEqual(got, [first]);
    engine.cancelDetail(a);
    finishTiles!();
    assert.deepEqual(await pending, []);
    assert.deepEqual(got, [first]);
    assert.equal(closedLateTiles, 1);
  });

  await t.test('full detail says what it is doing, and is kept after zooming out: zooming in again develops nothing', async () => {
    Object.defineProperty(globalThis.navigator, 'deviceMemory', { value: 8, configurable: true });
    t.after(() => { delete (globalThis.navigator as unknown as { deviceMemory?: number }).deviceMemory; });
    const opens = () => sent.filter((s) => s.job.type === 'detail-open').length;
    const before = opens();
    const rect = { x: 0, y: 0, width: 512, height: 512 };
    const asked = engine.detailTiles(a, [rect]);
    const said = engine.snapshot().detailProgress;
    assert.equal(said?.id, a);
    assert.equal(said?.step, 'waiting', 'never a bare 0%: it says it is waiting (and for what)');
    assert.equal((await asked).length, 1);
    assert.equal(engine.snapshot().detailProgress, null, 'ready: nothing more to say');
    engine.cancelDetail(a);
    assert.equal((await engine.detailTiles(a, [rect])).length, 1);
    assert.equal(opens() - before, 1, 'one develop for two zooms');
    engine.cancelDetail(a);
    engine.setFocus(b);
    assert.equal(engine.snapshot().detailProgress, null);
    // Another photo on screen: the first photo's full detail is let go (one full-size picture at a time).
    const forgets = sent.filter((s) => s.job.type === 'forget' && (s.job as { detailOnly?: boolean }).detailOnly);
    assert.ok(forgets.some((s) => (s.job as { id?: string }).id === a));
    engine.setFocus(null);
  });

  await t.test('a cloud route takes only confirmed RAWs: a JPEG in the same export runs here and nothing is sent', async () => {
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => { calls += 1; throw new Error('no network expected'); }) as typeof fetch;
    try {
      const service = { service: 'inflight-processing' as const, protocol: 2, kinds: ['export' as const], maxInputBytes: 1e9, keepsCopies: false, concurrency: 2, directMaxBytes: 1e6, uploads: true, msPerMegapixel: null };
      const done = await engine.exportPhotos({
        photoIds: [b], format: 'jpeg', longEdge: null, quality: 0.9, formats: ['full'],
        cloud: { endpoint: 'http://127.0.0.1:9', service, photoIds: [b], stillOn: () => true },
      }, () => undefined);
      assert.equal(calls, 0);
      assert.deepEqual(done.cloud, { sent: 0, returned: 0, fellBack: [], copiesDeletedConfirmed: 0, onDevice: 1 });
      assert.equal(done.files!.length, 1);
      assert.equal(done.files![0].place, 'device');
    } finally { globalThis.fetch = realFetch; }
  });

  await t.test('an export given a place already chosen saves there and asks nothing itself', async () => {
    const saved: string[] = [];
    const jobId = engine.startExport({
      photoIds: [b], format: 'jpeg', longEdge: null, quality: 0.9, saveTo: { where: '/Out/run', save: async (_blob, name) => { saved.push(name); } },
    });
    await settle(() => engine.snapshot().jobs.find((j) => j.id === jobId)?.status === 'done', 8000);
    assert.deepEqual(saved, engine.snapshot().jobs.find((j) => j.id === jobId)!.files.map((f) => f.name));
    assert.equal(saved.length, 1);
    // The receipt says what was really saved, and where.
    assert.deepEqual(engine.snapshot().jobs.find((j) => j.id === jobId)!.saved, { count: 1, where: '/Out/run' });
    engine.dismissJob(jobId);
  });

  await t.test('copy this edit to another photo: one step there, same parts and frame', () => {
    engine.setAutoPart(a, 'noise', false);
    assert.equal(engine.copyEditTo(a, [b, a, 'nope']), 1);
    const photo = engine.snapshot().photos.find((p) => p.id === b)!;
    assert.equal(photo.edit.autoParts!.find((p) => p.part === 'noise')!.on, false);
    assert.equal(photo.edit.recipe!.contrast, 0.3);
  });

  await t.test('copy only the chosen parts: Light leaves the photo its own colour, and Undo steps it back', () => {
    engine.updateRecipe(a, { contrast: 0.5, warmth: 0.4 });
    engine.updateRecipe(b, { warmth: -0.2 });
    assert.equal(engine.copyEditTo(a, [b], ['light']), 1);
    let photo = engine.snapshot().photos.find((p) => p.id === b)!;
    assert.equal(photo.edit.recipe!.contrast, 0.5);
    assert.equal(photo.edit.recipe!.warmth, -0.2);
    engine.undo(b);
    photo = engine.snapshot().photos.find((p) => p.id === b)!;
    assert.equal(photo.edit.recipe!.contrast, 0.3);
    assert.equal(photo.edit.recipe!.warmth, -0.2);
    // Nothing chosen: nothing copied.
    assert.equal(engine.copyEditTo(a, [b], []), 0);
  });

  await t.test('a subject name the person gives is theirs and sure; an empty one gives the suggestion back', () => {
    assert.equal(engine.setSubjectNames([{ id: a, name: '  Spitfire ' }]), 1);
    assert.deepEqual(engine.snapshot().photos.find((p) => p.id === a)!.subjectName, { name: 'Spitfire', sure: true, source: 'person' });
    assert.equal(engine.setSubjectNames([{ id: a, name: 'Spitfire' }]), 0, 'the same name again changes nothing');
    assert.equal(engine.setSubjectNames([{ id: a, name: '' }, { id: 'nope', name: 'x' }]), 1);
    assert.equal(engine.snapshot().photos.find((p) => p.id === a)!.subjectName ?? null, null);
  });

  await t.test('keywords and collections are set as whole lists, tidied, and the same lists again change nothing', () => {
    assert.equal(engine.setTags([{ id: a, keywords: ['birds>kingfisher', 'Birds > Kingfisher'], collections: ['Trip'] }]), 1);
    const photo = engine.snapshot().photos.find((p) => p.id === a)!;
    assert.deepEqual(photo.keywords, ['birds > kingfisher']);
    assert.deepEqual(photo.collections, ['Trip']);
    assert.equal(engine.setTags([{ id: a, keywords: ['birds > kingfisher'] }]), 0);
    assert.equal(engine.setTags([{ id: a, keywords: [], collections: [] }, { id: 'nope', keywords: ['x'] }]), 1);
    assert.deepEqual(engine.snapshot().photos.find((p) => p.id === a)!.keywords, []);
  });

  await t.test('a Share video runs as an engine job: progress, a receipt, Stop, and a failure named in words', async () => {
    let release: () => void = () => {};
    const id = engine.startTask({
      kind: 'video', name: 'Video · a.jpg', total: 1,
      run: async (report) => { report(10, 180); await new Promise<void>((resolve) => { release = resolve; }); report(180, 180); return { failed: [], saved: { count: 1, where: '/Out/a.mp4' } }; },
    });
    await settle(() => engine.snapshot().jobs.find((j) => j.id === id)?.done === 10);
    const running = engine.snapshot().jobs.find((j) => j.id === id)!;
    assert.equal(running.kind, 'video');
    assert.equal(running.status, 'running');
    assert.equal(running.total, 180);
    release();
    await settle(() => engine.snapshot().jobs.find((j) => j.id === id)?.status === 'done');
    assert.deepEqual(engine.snapshot().jobs.find((j) => j.id === id)!.saved, { count: 1, where: '/Out/a.mp4' }, 'the receipt knows the file and where');

    const stopId = engine.startTask({
      kind: 'video', name: 'Video · b.jpg', total: 1,
      run: (report, signal) => new Promise((resolve) => {
        report(1, 180);
        signal.addEventListener('abort', () => resolve({ failed: [{ id: 'b', name: 'b', message: 'videoErrCancelled' }] }));
      }),
    });
    await settle(() => engine.snapshot().jobs.find((j) => j.id === stopId)?.done === 1);
    engine.stopJob(stopId);
    await settle(() => engine.snapshot().jobs.find((j) => j.id === stopId)?.status === 'stopped');
    assert.deepEqual(engine.snapshot().jobs.find((j) => j.id === stopId)!.failed, [], 'stopping is not a failure');

    // The desktop Save dialog cancelled: the video is not saved, so the job ends as stopped (never "Video saved.").
    const cancelId = engine.startTask({
      kind: 'video', name: 'Video · d.jpg', total: 1, run: async () => ({ failed: [{ id: 'd', name: 'd', message: 'videoErrCancelled' }] }),
    });
    await settle(() => engine.snapshot().jobs.find((j) => j.id === cancelId)?.status !== 'running');
    const cancelled = engine.snapshot().jobs.find((j) => j.id === cancelId)!;
    assert.equal(cancelled.status, 'stopped');
    assert.deepEqual(cancelled.failed, []);
    assert.equal(cancelled.saved, undefined, 'nothing saved is never reported as saved');

    // A Share save whose folder question was cancelled: every file listed as cancelled, so the job is stopped, not "done".
    const shareCancelId = engine.startTask({
      kind: 'export', name: 'Share · 1 photo', total: 2,
      run: async () => ({ failed: [{ id: 'a', name: 'a', message: 'msgExportCancelled' }, { id: 'a', name: 'a', message: 'msgExportCancelled' }] }),
    });
    await settle(() => engine.snapshot().jobs.find((j) => j.id === shareCancelId)?.status !== 'running');
    assert.equal(engine.snapshot().jobs.find((j) => j.id === shareCancelId)!.status, 'stopped');

    const failId = engine.startTask({ kind: 'video', name: 'Video · c.jpg', total: 1, run: async () => { throw new Error('videoNoEncoder'); } });
    await settle(() => engine.snapshot().jobs.find((j) => j.id === failId)?.status === 'failed');
    assert.equal(engine.snapshot().jobs.find((j) => j.id === failId)!.failed[0].message, 'videoNoEncoder');
  });

  await t.test('still saves run in order and stopping a waiter does not touch the running save', async () => {
    const started: string[] = [];
    let finishFirst!: () => void;
    const get = (id: string) => engine.snapshot().jobs.find((job) => job.id === id);
    const first = engine.startTask({
      kind: 'share', name: 'First', total: 1,
      run: async () => {
        started.push('first');
        await new Promise<void>((resolve) => { finishFirst = resolve; });
        throw new Error('msgExportFailed');
      },
    });
    const stopped = engine.startTask({
      kind: 'share', name: 'Stop this', total: 1,
      run: async () => { started.push('should not start'); return { failed: [] }; },
    });
    const last = engine.startTask({
      kind: 'share', name: 'Last', total: 1,
      run: async (report) => {
        started.push('last');
        report(1, 1);
        return { failed: [], saved: { count: 1, where: '/Different folder' } };
      },
    });
    await settle(() => started.length > 0);
    assert.deepEqual(started, ['first']);
    assert.equal(get(last)?.waitingFor, 'export');
    engine.stopJob(stopped);
    await settle(() => get(stopped)?.status === 'stopped');
    assert.equal(get(first)?.status, 'running');
    assert.equal(get(last)?.step, 'waiting');
    assert.deepEqual(started, ['first']);
    finishFirst();
    await settle(() => get(last)?.status === 'done');
    assert.equal(get(first)?.status, 'failed');
    assert.equal(get(stopped)?.saved, undefined);
    assert.equal(get(last)?.waitingFor, null);
    assert.deepEqual(get(last)?.saved, { count: 1, where: '/Different folder' });
    assert.deepEqual(started, ['first', 'last']);
  });

  await t.test('a copy to edit differently: same file, beside the original, its own edit and Undo, never touches the original', async () => {
    const before = engine.snapshot().photos.find((p) => p.id === a)!;
    const copyId = engine.makeCopy(a)!;
    assert.ok(copyId && copyId !== a);
    let photos = engine.snapshot().photos;
    const at = photos.findIndex((p) => p.id === a);
    assert.equal(photos[at + 1].id, copyId, 'the copy sits right after its original');
    const copy = photos[at + 1];
    assert.equal(copy.copyOf, a);
    assert.equal(copy.copyNumber, 2);
    assert.equal(copy.name, before.name);
    assert.equal(copy.picked, true);
    assert.equal(copy.groupId, before.groupId, 'same burst and scene as its original');
    await settle(() => engine.snapshot().photos.find((p) => p.id === copyId)!.edit.status === 'ready');
    assert.deepEqual(engine.snapshot().photos.find((p) => p.id === copyId)!.edit.recipe, before.edit.recipe, 'starts from the original\'s edit');
    engine.updateRecipe(copyId, { contrast: -0.8 });
    photos = engine.snapshot().photos;
    assert.equal(photos.find((p) => p.id === copyId)!.edit.recipe!.contrast, -0.8);
    assert.equal(photos.find((p) => p.id === a)!.edit.recipe!.contrast, before.edit.recipe!.contrast, 'the original keeps its own edit');
    engine.undo(copyId);
    assert.equal(engine.snapshot().photos.find((p) => p.id === copyId)!.edit.recipe!.contrast, before.edit.recipe!.contrast);
    // A second copy (from the copy) is Copy 3 and goes after Copy 2; a new pick suggestion never drops a copy.
    const third = engine.makeCopy(copyId)!;
    photos = engine.snapshot().photos;
    assert.equal(photos.find((p) => p.id === third)!.copyNumber, 3);
    assert.deepEqual(photos.slice(at, at + 3).map((p) => p.id), [a, copyId, third]);
    engine.pick({ count: 2, spreadBursts: true, spreadScenes: true });
    assert.ok(engine.snapshot().photos.filter((p) => p.copyOf === a).every((p) => p.picked));
    assert.equal(engine.makeCopy('nope'), null);
  });

  await t.test('a Share save goes ahead of the edit queue: the photo it needs is edited first, background edits wait', async () => {
    engine.addFiles([jpeg('c.jpg'), jpeg('d.jpg')]);
    await settle(() => engine.snapshot().counts.measured === 4);
    const [c, d] = engine.snapshot().photos.filter((p) => p.name === 'c.jpg' || p.name === 'd.jpg').map((p) => p.id);
    let release: () => void = () => {};
    let preparedStatus = '';
    const id = engine.startTask({
      kind: 'export', name: 'Share · 1 photos', total: 1,
      run: async (report, signal) => {
        const photo = await engine.prepareForExport(c, signal);
        preparedStatus = photo?.edit.status ?? 'missing';
        await new Promise<void>((resolve) => { release = resolve; });
        report(1, 1);
        return { failed: [] };
      },
    });
    await settle(() => preparedStatus !== '');
    assert.equal(preparedStatus, 'ready', 'edited first, at the save\'s priority');
    const status = () => engine.snapshot().photos.find((p) => p.id === d)!.edit.status;
    // A background edit (the pick queue) waits while the save runs...
    engine.setPicked(d, true);
    engine.editPicks();
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(status(), 'queued', 'background edits wait while the save runs');
    // ...but a photo asked for now goes ahead of it (heavyLock.ts: class 1 before an export's class 2).
    engine.editNow(d);
    await settle(() => status() === 'ready');
    assert.equal(engine.snapshot().jobs.find((j) => j.id === id)?.status, 'running', 'while the save still runs');
    release();
    await settle(() => engine.snapshot().jobs.find((j) => j.id === id)?.status === 'done');
  });

  await t.test('"Edit N picks" then Edit opening on the first pick in the same task: that pick is analysed in the foreground lane', async () => {
    engine.addFiles([jpeg('first-pick.jpg')]);
    await settle(() => Boolean(engine.snapshot().photos.find((p) => p.name === 'first-pick.jpg')?.measures));
    const e = engine.snapshot().photos.find((p) => p.name === 'first-pick.jpg')!.id;
    engine.setPicked(e, true);
    const before = sent.length;
    // PickBar queues the picks, then Edit mounts and puts the first pick on screen (React flushes that in a microtask).
    engine.editPicks();
    queueMicrotask(() => engine.setFocus(e));
    await settle(() => engine.snapshot().photos.find((p) => p.id === e)!.edit.status === 'ready');
    const analyses = sent.slice(before).filter((s) => s.job.type === 'analyse' && (s.job as { id: string }).id === e);
    assert.deepEqual(analyses.map((s) => s.lane), ['foreground'], 'the photo on screen gets its exact picture, not a background hand-over');
    assert.ok(engine.exactBitmap(e), 'its exact picture is there to draw');
    engine.setFocus(null);
  });

  await t.test('a Share save is ONE job counting files: the engine export inside it adds no job, and its receipt lists formats', async () => {
    const jobsBefore = engine.snapshot().jobs.length;
    let exported = 0;
    const id = engine.startTask({
      kind: 'share', name: 'Share · 3 files from 1 photo', total: 3,
      run: async (report, signal) => {
        const result = await engine.exportNow({ photoIds: [a], format: 'jpeg', longEdge: null, quality: 0.9, formats: ['full'] }, () => undefined, signal);
        exported = result.files?.length ?? 0;
        report(3, 3);
        // One drawn file could not be made: the save is still done (two files were saved), and the failure is named.
        return { failed: [{ id: a, name: 'a.jpg', message: 'msgShareTooLarge' }], notes: ['Your frame: 1 file', 'Instagram 4:5: 1 file'], saved: { count: 2, where: null } };
      },
    });
    await settle(() => engine.snapshot().jobs.find((j) => j.id === id)?.status === 'done', 8000);
    assert.equal(exported, 1);
    assert.equal(engine.snapshot().jobs.length, jobsBefore + 1, 'the export inside the save is not a second job');
    const job = engine.snapshot().jobs.find((j) => j.id === id)!;
    assert.equal(job.kind, 'share');
    assert.deepEqual(job.notes, ['Your frame: 1 file', 'Instagram 4:5: 1 file']);
    assert.equal(job.failed[0].message, 'msgShareTooLarge');
    // The receipt's files come from what the run really saved (#2071), with the per-format lines (#2064).
    assert.deepEqual(job.saved, { count: 2, where: null });
  });

  await t.test('Edit by hand: no batch; the photo on screen opens as shot; Auto is one Undo step for that photo only', async () => {
    const measuredBefore = engine.snapshot().counts.measured;
    engine.addFiles([jpeg('e.jpg'), jpeg('f.jpg')]);
    await settle(() => engine.snapshot().counts.measured === measuredBefore + 2);
    const byName = (name: string) => engine.snapshot().photos.find((p) => p.name === name)!;
    const c = byName('e.jpg').id, d = byName('f.jpg').id;
    engine.setPicked(c, true);
    engine.setPicked(d, true);
    const batches = engine.snapshot().jobs.filter((j) => j.kind === 'edit-best').length;
    const analysesBefore = sent.filter((s) => s.job.type === 'analyse').length;
    engine.editPicks({ auto: false });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(engine.snapshot().jobs.filter((j) => j.kind === 'edit-best').length, batches, 'no "Editing your best" job');
    assert.equal(byName('e.jpg').edit.status, 'none');
    assert.equal(sent.filter((s) => s.job.type === 'analyse').length, analysesBefore, 'nothing analysed until it is on screen');

    engine.setFocus(c, [d]);
    await settle(() => byName('e.jpg').edit.status === 'ready');
    const analyse = sent.filter((s) => s.job.type === 'analyse').at(-1)!;
    assert.equal(analyse.lane, 'foreground');
    assert.equal((analyse.job as { strength: number }).strength, 0, 'opened as shot');
    assert.equal(byName('e.jpg').edit.strength, 0);
    assert.equal(byName('f.jpg').edit.status, 'none', 'the next pick is not edited behind it');

    engine.autoEdit(c);
    let photo = byName('e.jpg');
    assert.equal(photo.edit.strength, 1);
    assert.equal(photo.edit.recipe!.exposure, 1, 'the automatic edit, at full strength');
    assert.equal(engine.snapshot().jobs.filter((j) => j.kind === 'edit-best').length, batches, 'Auto never starts the batch');
    assert.equal(byName('f.jpg').edit.status, 'none');
    engine.undo(c);
    photo = byName('e.jpg');
    assert.equal(photo.edit.strength, 0, 'one Undo step takes it back');

    // Auto on a pick not prepared yet: analysed now, in the foreground, opening with Auto applied.
    engine.autoEdit(d);
    await settle(() => byName('f.jpg').edit.status === 'ready');
    assert.equal(byName('f.jpg').edit.strength, 1);
    assert.equal(sent.filter((s) => s.job.type === 'analyse').at(-1)!.lane, 'foreground');
  });

  stopWatching();
  assert.deepEqual(saidExactTooSoon, [], 'never Exact before an exact picture');
  engine.dispose();
});
