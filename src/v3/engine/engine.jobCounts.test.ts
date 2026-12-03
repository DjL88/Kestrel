/**
 * The "Editing your best" job counts what was asked, and a finished job stays finished (owner, V3 test on V2Proto,
 * 1 Dec 2026): one photo chosen said "1 of 2", and a new photo piled into a job that had already finished ("67%"). Driven
 * under Node with stand-in workers, as engine.handRoute.test.ts.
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

/** Just enough IndexedDB for persistence.ts: one database, one store, get and put, kept in memory across engines. */
const rows = new Map<string, unknown>();
function fakeRequest<T>(result: () => T) {
  const req: { result?: T; onsuccess?: () => void; onerror?: () => void } = {};
  setTimeout(() => { req.result = result(); req.onsuccess?.(); }, 0);
  return req;
}
const fakeDb = {
  objectStoreNames: { contains: () => true },
  createObjectStore() { /* already there */ },
  close() { /* nothing open */ },
  transaction() {
    const tx: { oncomplete?: () => void; onerror?: () => void; onabort?: () => void; objectStore: () => unknown } = {
      objectStore: () => ({
        get: (key: string) => fakeRequest(() => structuredClone(rows.get(key))),
        put: (value: unknown, key: string) => { rows.set(key, structuredClone(value)); setTimeout(() => tx.oncomplete?.(), 0); },
      }),
    };
    return tx;
  },
};

const g = globalThis as unknown as Record<string, unknown>;
g.Worker = FakeWorker;
g.indexedDB = { open: () => fakeRequest(() => fakeDb) };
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

const editJobs = (engine: V3Engine) => engine.snapshot().jobs.filter((j) => j.kind === 'edit-best');

test('Editing your best counts exactly what was asked, and a finished job is never reopened', async (t) => {
  await t.test('one photo chosen: "1 of 1", never more', async () => {
    const { engine } = await openShoot();
    engine.pick({ count: 1, spreadBursts: true, spreadScenes: true });
    assert.equal(engine.snapshot().photos.filter((p) => p.picked).length, 1);
    engine.editPicks({ auto: true });
    const job = editJobs(engine).at(-1)!;
    assert.equal(job.total, 1, 'the job is the one photo asked for');
    await settle(() => editJobs(engine).at(-1)!.status === 'done');
    const done = editJobs(engine).at(-1)!;
    assert.deepEqual([done.done, done.total], [1, 1]);
    engine.dispose();
  });

  sent.length = 0;
  rows.clear();

  await t.test('choosing again after a finished job starts a new job at "0 of N"; the finished one keeps its receipt', async () => {
    const { engine, id } = await openShoot();
    engine.setPicked(id('a.jpg'), true);
    engine.setPicked(id('b.jpg'), true);
    engine.editPicks({ auto: true });
    await settle(() => editJobs(engine).at(-1)!.status === 'done');
    const first = editJobs(engine).at(-1)!;
    assert.deepEqual([first.done, first.total], [2, 2]);
    // A new photo is added and chosen.
    holdBackground = true;
    engine.setPicked(id('c.jpg'), true);
    engine.editPicks({ auto: true });
    const jobs = editJobs(engine);
    const again = jobs.find((j) => j.id === first.id)!;
    assert.deepEqual([again.status, again.done, again.total], ['done', 2, 2], 'the finished job is left as it ended');
    const second = jobs.find((j) => j.id !== first.id && j.status !== 'done');
    assert.ok(second, 'the new work is a new job');
    assert.deepEqual([second.done, second.total], [0, 1], '"0 of 1", not 67%');
    releaseBackground();
    await settle(() => editJobs(engine).find((j) => j.id === second.id)!.status === 'done');
    engine.dispose();
  });

  sent.length = 0;
  rows.clear();

  await t.test('choosing again while a job runs: the new choice is its own job, counting only what it asked for', async () => {
    const { engine, id } = await openShoot();
    holdBackground = true;
    for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) engine.setPicked(id(name), true);
    engine.editPicks({ auto: true });
    await settle(() => sent.some((s) => s.lane === 'background' && s.job.type === 'analyse'));
    const first = editJobs(engine).at(-1)!;
    // The person now chooses one photo only (Choose's Edit 1 pick).
    engine.pick({ count: 1, spreadBursts: true, spreadScenes: true });
    engine.editPicks({ auto: true });
    const now = editJobs(engine);
    const newest = now.at(-1)!;
    const kept = engine.snapshot().photos.filter((p) => p.picked).length;
    assert.equal(kept, 1);
    assert.ok(newest.total <= 1, `the job counts only the photo asked for (${newest.done} of ${newest.total})`);
    const old = now.find((j) => j.id === first.id);
    if (old && old.id !== newest.id) assert.ok(old.status !== 'running', 'the earlier job is ended, not left running');
    releaseBackground();
    await settle(() => editJobs(engine).every((j) => j.status !== 'running' && j.status !== 'paused'));
    engine.dispose();
  });
});

test('resuming an Auto edit job clears the paused state before the next photo settles', async () => {
  rows.clear();
  sent.length = 0;
  const { engine, id } = await openShoot();
  try {
    holdBackground = true;
    engine.setPicked(id('a.jpg'), true);
    engine.editPicks({ auto: true });
    const job = editJobs(engine).at(-1)!;
    engine.pauseJob(job.id, true);
    assert.equal(editJobs(engine).at(-1)?.status, 'paused');
    engine.pauseJob(job.id, false);
    assert.equal(editJobs(engine).at(-1)?.status, 'running');
    releaseBackground();
    await settle(() => editJobs(engine).at(-1)?.status === 'done');
  } finally {
    releaseBackground();
    engine.dispose();
  }
});

test('photos being edited always belong to an engine job with an id, so Jobs can offer Pause and Stop (owner, 2 Dec)', async (t) => {
  sent.length = 0;
  rows.clear();

  await t.test('pressing "Edit my best" again while picks still wait: they join the new job, never left editing without one', async () => {
    const { engine, id } = await openShoot();
    holdBackground = true;
    for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) engine.setPicked(id(name), true);
    engine.editPicks({ auto: true });
    await settle(() => sent.some((s) => s.lane === 'background' && s.job.type === 'analyse'));
    // The same press again (the owner pressed "Edit 20 picks" while the picks were already queued).
    engine.editPicks({ auto: true });
    const running = editJobs(engine).filter((j) => j.status === 'running' || j.status === 'paused');
    assert.equal(running.length, 1, 'one running "Editing your best" job, with an id');
    assert.equal(running[0].total, 3, 'it counts every pick still on its way, queued or being prepared');
    // Pause and Stop act on it.
    engine.pauseJob(running[0].id, true);
    assert.equal(editJobs(engine).find((j) => j.id === running[0].id)!.status, 'paused');
    engine.pauseJob(running[0].id, false);
    engine.stopJob(running[0].id);
    assert.ok(editJobs(engine).find((j) => j.id === running[0].id)!.status !== 'running', 'Stop answers at once');
    releaseBackground();
    await settle(() => editJobs(engine).every((j) => j.status !== 'running' && j.status !== 'paused'));
    engine.dispose();
  });

  sent.length = 0;
  rows.clear();

  await t.test('Pause and Stop by the editing-all id answer at once, and finished picks stay ready', async () => {
    const { EDITING_ALL_JOB } = await import('../contract');
    const { engine, id } = await openShoot();
    holdBackground = true;
    for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) engine.setPicked(id(name), true);
    engine.editPicks({ auto: true });
    await settle(() => sent.some((s) => s.lane === 'background' && s.job.type === 'analyse'));
    engine.pauseJob(EDITING_ALL_JOB, true);
    assert.equal(engine.snapshot().editingPaused, true);
    engine.pauseJob(EDITING_ALL_JOB, false);
    assert.equal(engine.snapshot().editingPaused, false);
    engine.stopJob(EDITING_ALL_JOB);
    const queued = engine.snapshot().photos.filter((p) => p.edit.status === 'queued');
    assert.equal(queued.length, 0, 'nothing is left waiting in the queue');
    assert.ok(editJobs(engine).every((j) => j.status !== 'running'), 'the job is stopped, not left running');
    releaseBackground();
    await wait(100);
    assert.equal(engine.snapshot().photos.filter((p) => p.picked).length, 3, 'stopping never takes photos out of the picks');
    engine.dispose();
  });
});

test('stopping the batch keeps the photo on screen and a separate Edit now request', async (t) => {
  const { EDITING_ALL_JOB } = await import('../contract');
  for (const stopAll of [false, true]) {
    await t.test(stopAll ? 'Stop all background editing' : 'Stop this Editing your best job', async () => {
      rows.clear();
      sent.length = 0;
      const { engine, id, photo } = await openShoot();
      try {
        holdBackground = true;
        for (const name of NAMES) engine.setPicked(id(name), true);
        engine.editPicks({ auto: true });
        await settle(() => analysesOf(id('a.jpg')).length === 1);
        const batch = editJobs(engine).find((job) => job.status === 'running')!;
        engine.setFocus(id('b.jpg'));
        engine.editNow(id('c.jpg'));
        assert.equal(photo('b.jpg').edit.status, 'queued', 'the on-screen request is waiting for the single slot');
        assert.equal(photo('c.jpg').edit.status, 'queued', 'Edit now is waiting for the single slot');

        engine.stopJob(stopAll ? EDITING_ALL_JOB : batch.id);

        assert.equal(editJobs(engine).find((job) => job.id === batch.id)?.status, 'stopped');
        assert.equal(photo('d.jpg').edit.status, 'none', 'an ordinary batch pick stops');
        assert.equal(photo('b.jpg').edit.status, 'queued', 'Stop must not discard the photo on screen');
        assert.equal(photo('c.jpg').edit.status, 'queued', 'Stop must not discard a separate Edit now request');
        releaseBackground();
        await settle(() => ['b.jpg', 'c.jpg'].every((name) => photo(name).edit.status === 'ready'));
        for (const name of ['b.jpg', 'c.jpg']) assert.deepEqual(analysesOf(id(name)).map((s) => s.lane), ['foreground']);
        assert.deepEqual(analysesOf(id('d.jpg')), []);
        assert.equal(photo('d.jpg').picked, true, 'Stop keeps the pick');
      } finally {
        releaseBackground();
        engine.dispose();
      }
    });
  }
});
