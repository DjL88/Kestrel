/**
 * "Edit by hand" against "Auto edit all", driven under Node with stand-in workers and an in-memory IndexedDB: the route is
 * kept per pick (and across a reload), switching to by hand stops the batch with an honest receipt and leaves nothing
 * waiting in the background, and "Auto edit all" afterwards includes the picks opened as shot by hand.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { EditJob, EditReply, MeasureJob, MeasureReply } from './protocol';
import type { V3Engine, V3Measures } from '../contract';

type Sent = { lane: string; job: EditJob };
const sent: Sent[] = [];
/** While true, the background lane holds its analyse replies (a slow batch), released by `releaseBackground`. */
let holdBackground = false;
const held: (() => void)[] = [];
const releaseBackground = () => { holdBackground = false; for (const send of held.splice(0)) send(); };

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
      if (this.lane === 'background' && holdBackground) held.push(send); else send();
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
const analysesOf = (id: string) => sent.filter((s) => s.job.type === 'analyse' && (s.job as { id: string }).id === id);

test('Edit by hand and Auto edit all: per pick, across a reload, never a batch left running', async (t) => {
  await t.test('switching to by hand stops the batch (an honest, stopped receipt) and nothing more is analysed behind it', async () => {
    const { engine, id, photo } = await openShoot();
    for (const name of NAMES) engine.setPicked(id(name), true);
    holdBackground = true;
    engine.editPicks({ auto: true });
    await settle(() => sent.some((s) => s.lane === 'background' && s.job.type === 'analyse'));
    const busy = sent.filter((s) => s.lane === 'background' && s.job.type === 'analyse').map((s) => (s.job as { id: string }).id);
    assert.equal(busy.length, 1, 'the batch is on its first photo');

    engine.editPicks({ auto: false });
    const job = engine.snapshot().jobs.find((j) => j.kind === 'edit-best')!;
    assert.equal(job.status, 'stopped', 'the batch is stopped, not left running');
    assert.equal(job.done, 0, 'nothing is counted as edited that was not');
    const waiting = NAMES.map(id).filter((pid) => !busy.includes(pid));
    for (const pid of waiting) {
      const p = engine.snapshot().photos.find((x) => x.id === pid)!;
      assert.equal(p.edit.status, 'none', 'out of the queue');
      assert.equal(p.edit.byHand, true, 'prepared by hand from now on');
    }
    releaseBackground();
    await settle(() => engine.snapshot().photos.find((p) => p.id === busy[0])!.edit.status === 'ready');
    await wait(150);
    assert.equal(sent.filter((s) => s.lane === 'background' && s.job.type === 'analyse').length, 1, 'no more batch photos are analysed');
    assert.equal(engine.snapshot().jobs.find((j) => j.id === job.id)!.status, 'stopped');

    // A waiting pick opened now opens as shot, in the foreground.
    engine.setFocus(waiting[0], []);
    await settle(() => engine.snapshot().photos.find((p) => p.id === waiting[0])!.edit.status === 'ready');
    const asked = analysesOf(waiting[0]).at(-1)!;
    assert.equal(asked.lane, 'foreground');
    assert.equal((asked.job as { strength: number }).strength, 0, 'opened as shot');
    assert.equal(photo('a.jpg').picked, true);
    engine.dispose();
  });

  sent.length = 0;
  for (const table of tables.values()) table.clear();

  await t.test('a pick opened by hand stays by hand after a reload, even though the engine starts with Auto', async () => {
    let shoot = await openShoot();
    for (const name of NAMES) shoot.engine.setPicked(shoot.id(name), true);
    shoot.engine.editPicks({ auto: false });
    shoot.engine.setFocus(shoot.id('a.jpg'), []);
    await settle(() => shoot.photo('a.jpg').edit.status === 'ready');
    assert.equal(shoot.photo('a.jpg').edit.strength, 0);
    await wait(600); // the store writes every pick's route
    shoot.engine.dispose();
    await wait(50);

    // The next session: a fresh engine (its default is Auto, as before the setting reaches it), the same files.
    sent.length = 0;
    shoot = await openShoot();
    await settle(() => shoot.photo('b.jpg').picked && shoot.photo('b.jpg').edit.byHand === true);
    shoot.engine.setFocus(shoot.id('b.jpg'), []);
    await settle(() => shoot.photo('b.jpg').edit.status === 'ready');
    assert.equal((analysesOf(shoot.id('b.jpg')).at(-1)!.job as { strength: number }).strength, 0, 'b opens as shot: its remembered route');
    assert.equal(shoot.photo('b.jpg').edit.strength, 0);

    shoot.engine.dispose();
  });

  sent.length = 0;
  for (const table of tables.values()) table.clear();

  await t.test('unticking Auto edit all while the batch runs stops it; ticking it again starts nothing by itself', async () => {
    const { engine, id, photo } = await openShoot();
    for (const name of NAMES) engine.setPicked(id(name), true);
    holdBackground = true;
    engine.editPicks({ auto: true });
    await settle(() => sent.some((s) => s.lane === 'background' && s.job.type === 'analyse'));
    engine.setEditRoute(false);
    const job = engine.snapshot().jobs.find((j) => j.kind === 'edit-best')!;
    assert.equal(job.status, 'stopped', 'the unticked box stops the batch');
    assert.equal(engine.snapshot().photos.filter((p) => p.edit.status === 'queued').length, 0, 'nothing waits in the background');
    releaseBackground();
    await wait(150);
    assert.equal(sent.filter((s) => s.lane === 'background' && s.job.type === 'analyse').length, 1, 'no more batch photos are analysed');
    engine.setEditRoute(true);
    await wait(100);
    assert.equal(sent.filter((s) => s.lane === 'background' && s.job.type === 'analyse').length, 1, 'ticking it again queues nothing');
    assert.equal(photo('a.jpg').picked, true, 'picks are untouched');
    engine.dispose();
  });

  sent.length = 0;
  for (const table of tables.values()) table.clear();

  await t.test('a pick with no route of its own yet takes the remembered setting the shell gives at start', async () => {
    const { engine, id, photo } = await openShoot();
    engine.setEditRoute(false);
    engine.setPicked(id('a.jpg'), true);
    engine.setFocus(id('a.jpg'), []);
    await settle(() => photo('a.jpg').edit.status === 'ready');
    assert.equal((analysesOf(id('a.jpg')).at(-1)!.job as { strength: number }).strength, 0);
    assert.equal(photo('a.jpg').edit.byHand, true, 'and keeps it');
    engine.setEditRoute(true);
    assert.equal(photo('a.jpg').edit.byHand, true, 'a changed setting never changes a pick that has a route');
    engine.dispose();
  });

  sent.length = 0;
  for (const table of tables.values()) table.clear();

  await t.test('Auto edit all after the hand route includes the picks opened as shot, and keeps hand changes', async () => {
    const { engine, id, photo } = await openShoot();
    for (const name of NAMES) engine.setPicked(id(name), true);
    engine.editPicks({ auto: false });
    for (const name of ['a.jpg', 'b.jpg']) {
      engine.setFocus(id(name), []);
      await settle(() => photo(name).edit.status === 'ready');
    }
    engine.updateRecipe(id('b.jpg'), { contrast: 0.3 }); // a hand change on b
    assert.equal(photo('a.jpg').edit.strength, 0);

    engine.editPicks({ auto: true });
    assert.equal(photo('a.jpg').edit.strength, 1, 'a, opened as shot and untouched, now has Auto');
    assert.equal(photo('a.jpg').edit.recipe!.exposure, 1);
    assert.equal(photo('a.jpg').edit.byHand, false);
    assert.equal(photo('b.jpg').edit.strength, 0, 'b, changed by hand, is left as the person made it');
    assert.equal(photo('b.jpg').edit.recipe!.contrast, 0.3);
    assert.equal(photo('b.jpg').edit.byHand, true);
    engine.undo(id('a.jpg'));
    assert.equal(photo('a.jpg').edit.strength, 0, 'Auto on a is one Undo step');

    // c and d were never opened: the batch edits them with Auto.
    await settle(() => photo('c.jpg').edit.status === 'ready' && photo('d.jpg').edit.status === 'ready');
    assert.equal(photo('c.jpg').edit.strength, 1);
    assert.equal(photo('d.jpg').edit.strength, 1);
    const job = engine.snapshot().jobs.find((j) => j.kind === 'edit-best')!;
    assert.equal(job.total, 2, 'the batch is the two picks it edits');
    engine.dispose();
  });
});
