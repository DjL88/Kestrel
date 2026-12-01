/**
 * Closing and reopening keeps the work done (owner's test of the installed Windows app, 1 Dec 2026: 20 picks prepared by
 * "Editing your best" started all over again after a restart). Driven under Node with stand-in workers and an in-memory
 * IndexedDB kept across engines: a pick that was ready comes back ready, with its Auto result and recipe, and nothing is
 * analysed or queued again until the person opens it. The session is never closed cleanly (no dispose), as after a
 * crash or a forced close: each result has to be kept as it lands.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { EditJob, EditReply, MeasureJob, MeasureReply } from './protocol';
import type { V3Engine, V3Measures } from '../contract';

type Sent = { lane: string; job: EditJob };
const sent: Sent[] = [];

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
        dhash: '0000000000000000', meanLab: [50, 0, 0], score: 80, reasons: [],
      };
      this.reply({ type: 'measured', job: job.job, exif: {}, measures, thumb: new Blob(['t']), width: 64, height: 48 });
      return;
    }
    const job = message as EditJob;
    sent.push({ lane: this.lane, job });
    if (job.type === 'forget') return;
    this.reply({ type: 'started', job: job.job, waitedMs: 0 });
    const bitmap = { close() { /* stand-in */ } } as unknown as ImageBitmap;
    if (job.type === 'analyse') {
      const auto = { exposure: 1, warmth: 0.4, colour: 0, shadows: 0.3, denoiseOwn: 0.5 };
      const common = {
        type: 'analysed' as const, job: job.job, id: job.id, recipe: job.recipe ?? (job.strength === 0 ? { exposure: 0, warmth: 0, colour: 0 } : auto),
        before: new Blob(['b']), after: new Blob(['a']), mask: null, pixels: { width: 6000, height: 4000 },
        auto: { recipe: auto, steps: [], verdict: 'improved' as const, reason: null, subject: null, denoise: { global: 0.5, background: 0, subject: 0 } },
      };
      const send = () => {
        if (job.handOver) this.reply({ ...common, working: { buffer: new ArrayBuffer(8), width: 2, height: 1 } });
        else { this.working.add(job.id); this.reply({ ...common, bitmap }); }
      };
      send();
    } else if (job.type === 'adopt') {
      this.working.add(job.id);
      this.reply({ type: 'adopted', job: job.job, id: job.id });
    } else if (job.type === 'render') {
      this.reply(this.working.has(job.id)
        ? { type: 'rendered', job: job.job, id: job.id, bitmap, width: 2, height: 1, ms: 1 }
        : { type: 'missing', job: job.job, id: job.id });
    } else if (job.type === 'encode') {
      this.reply({ type: 'encoded', job: job.job, id: job.id, after: new Blob(['e']) });
    } else {
      this.reply({ type: 'error', job: job.job, message: 'msgEditFailed' });
    }
  }
}

/** Just enough IndexedDB for persistence.ts and measureCache.ts: get and put per database, kept in memory across engines. */
const rows = new Map<string, unknown>();
function fakeRequest<T>(result: () => T) {
  const req: { result?: T; onsuccess?: () => void; onerror?: () => void } = {};
  setTimeout(() => { req.result = result(); req.onsuccess?.(); }, 0);
  return req;
}
/** One table per database, as IndexedDB keeps them (the decisions and the kept measures use separate databases). */
const tables = new Map<string, Map<string, unknown>>([['inflight-v3', rows]]);
const fakeDbNamed = (name: string) => {
  const table = tables.get(name) ?? new Map<string, unknown>();
  tables.set(name, table);
  return {
    objectStoreNames: { contains: () => true },
    createObjectStore() { /* already there */ },
    close() { /* nothing open */ },
    transaction() {
      const tx: { oncomplete?: () => void; onerror?: () => void; onabort?: () => void; objectStore: () => unknown } = {
        objectStore: () => ({
          get: (key: string) => fakeRequest(() => structuredClone(table.get(key))),
          put: (value: unknown, key: string) => { table.set(key, structuredClone(value)); setTimeout(() => tx.oncomplete?.(), 0); },
        }),
      };
      return tx;
    },
  };
};

const g = globalThis as unknown as Record<string, unknown>;
g.Worker = FakeWorker;
g.indexedDB = { open: (name: string) => fakeRequest(() => fakeDbNamed(name)) };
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
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(80).fill(1)])], name, { type: 'image/jpeg', lastModified: 1 });
const NAMES = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'];
async function openShoot(): Promise<{ engine: V3Engine; id: (name: string) => string; photo: (name: string) => ReturnType<V3Engine['snapshot']>['photos'][number] }> {
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  engine.addFiles(NAMES.map(jpeg));
  await settle(() => engine.snapshot().counts.measured === NAMES.length);
  const photo = (name: string) => engine.snapshot().photos.find((p) => p.name === name)!;
  return { engine, id: (name) => photo(name).id, photo };
}
const analyses = () => sent.filter((s) => s.job.type === 'analyse');

test('reopening after Editing your best: the picks are still ready, nothing is analysed or queued again', async () => {
  const first = await openShoot();
  for (const name of NAMES) first.engine.setPicked(first.id(name), true);
  first.engine.editPicks({ auto: true });
  await settle(() => NAMES.every((name) => first.photo(name).edit.status === 'ready'));
  first.engine.updateRecipe(first.id('b.jpg'), { contrast: 0.3 }); // a hand change on top of Auto
  await wait(600); // the store's short write delay; no dispose: the window was closed or crashed
  const autoBefore = first.photo('a.jpg').edit.auto;
  assert.ok(autoBefore, 'Auto ran in the first session');

  // The next session: a fresh engine, the same files.
  sent.length = 0;
  const second = await openShoot();
  await settle(() => NAMES.every((name) => second.photo(name).picked && second.photo(name).edit.status !== 'none'));
  await wait(300);
  for (const name of NAMES) {
    const edit = second.photo(name).edit;
    assert.equal(edit.status, 'ready', `${name} is still ready`);
    assert.ok(edit.auto, `${name} keeps its Auto result`);
    assert.ok(edit.recipe, `${name} keeps its recipe`);
  }
  assert.deepEqual(second.photo('a.jpg').edit.auto, autoBefore, 'the same Auto result, not a new one');
  assert.equal(second.photo('b.jpg').edit.recipe!.contrast, 0.3, 'the hand change is kept');
  assert.equal(analyses().length, 0, 'no pick is analysed again by itself');
  assert.equal(second.engine.snapshot().jobs.filter((j) => j.kind === 'edit-best').length, 0, 'no new Editing your best');

  // Opening one draws it again (one photo, in the foreground) and it stays ready with its kept recipe.
  second.engine.setFocus(second.id('b.jpg'), []);
  await settle(() => analyses().length === 1 && second.photo('b.jpg').edit.status === 'ready' && second.photo('b.jpg').edit.afterUrl !== null);
  assert.equal(analyses()[0].lane, 'foreground');
  assert.equal((analyses()[0].job as { id: string }).id, second.id('b.jpg'));
  assert.equal(second.photo('b.jpg').edit.recipe!.contrast, 0.3);
  assert.equal(analyses().length, 1, 'only the photo on screen');
  second.engine.dispose();
  first.engine.dispose();
});
