/**
 * The engine's screen previews (`screenPreview`, engine.ts), driven under Node with stand-in workers that speak the real
 * protocol (protocol.ts). The pure LRU is tested in screenPreviewCache.test.ts; this checks the scheduling round it: one
 * at a time in a worker of its own, the asked-for photo first, requests not started for photos no longer near the
 * selection dropped (resolving null), duplicates shared, an evicted preview handing its photo back to the thumbnail, and
 * "none inside" remembered while a time-out or a worker error is not (the photo may be asked for again).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { MeasureJob, MeasureReply, ScreenJob, ScreenReply } from './protocol';
import type { V3Engine, V3Measures } from '../contract';

type Answer = 'blob' | 'none' | 'hang' | 'error';
interface Asked { name: string; worker: FakeWorker; answer(how: Answer): void }

/** Every screen job sent, in order; with `autoAnswer` off they wait for the test to answer them. */
const screenJobs: Asked[] = [];
let autoAnswer = true;
/** While true, the engine's 60 s worker time limit fires after a few milliseconds. */
let shortLimit = false;

/** A stand-in measure worker (measures at once) or screen worker (answers as the test says). */
class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  readonly name: string;
  terminated = false;
  private readonly kind: 'measure' | 'edit';

  constructor(url: URL | string, options?: { name?: string }) {
    this.kind = String(url).includes('measureWorker') ? 'measure' : 'edit';
    this.name = options?.name ?? '';
  }

  terminate() { this.terminated = true; }

  private reply(data: MeasureReply | ScreenReply) {
    setTimeout(() => { if (!this.terminated) this.onmessage?.({ data }); }, 0);
  }

  postMessage(message: MeasureJob | ScreenJob | { type: string; job: number }) {
    if (this.kind === 'edit') return; // not used here
    if (message.type === 'screen') {
      const job = message as ScreenJob;
      assert.equal(this.name, 'inflight-v3-screen', 'screen jobs go to the screen worker only');
      const asked: Asked = {
        name: job.name,
        worker: this,
        answer: (how) => {
          if (how === 'blob') this.reply({ type: 'screen', job: job.job, preview: new Blob([`mid ${job.name}`], { type: 'image/jpeg' }) });
          else if (how === 'none') this.reply({ type: 'screen', job: job.job, preview: null });
          else if (how === 'error') setTimeout(() => this.onerror?.({ preventDefault() {} }), 0);
          // 'hang': never answers
        },
      };
      screenJobs.push(asked);
      if (autoAnswer) asked.answer('blob');
      return;
    }
    assert.notEqual(this.name, 'inflight-v3-screen', 'measure jobs never go to the screen worker');
    const job = message as MeasureJob;
    const measures: V3Measures = {
      peakSharpness: 0.8, focusSharpness: null, exposure: 0.8, clippedHighlights: 0, clippedShadows: 0, noise: 2, separation: 0.5,
      dhash: '0000000000000000', meanLab: [50, 0, 0], score: 80, reasons: [],
    };
    this.reply({ type: 'measured', job: job.job, exif: {}, measures, thumb: new Blob(['t']), width: 64, height: 48 });
  }
}

const g = globalThis as unknown as Record<string, unknown>;
g.Worker = FakeWorker;
g.document = { body: { appendChild() {} }, createElement: () => ({ click() {}, remove() {}, style: {} }), hidden: true };
const realSetTimeout = setTimeout;
g.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
  const wait = shortLimit && ms === 60_000 ? 20 : ms;
  const timer = realSetTimeout(fn, wait, ...rest);
  if ((wait ?? 0) >= 2_000) (timer as unknown as { unref?: () => void }).unref?.();
  return timer;
}) as typeof setTimeout;

const settle = async (until: () => boolean, ms = 4000) => {
  const start = Date.now();
  while (!until()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((resolve) => realSetTimeout(resolve, 5));
  }
};

/** A promise the engine should settle soon: a test fails in seconds, not at the runner's time limit, when it never does. */
const soon = <T>(promise: Promise<T>, ms = 4000): Promise<T> => Promise.race([
  promise,
  new Promise<T>((_, reject) => { realSetTimeout(() => reject(new Error('never settled')), ms).unref(); }),
]);

const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(80).fill(1)])], name, { type: 'image/jpeg', lastModified: 1 });

const NAMES = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10', 'p11', 'p12'].map((n) => `${n}.jpg`);

test('screen previews: scheduling, sharing, eviction and failures', async (t) => {
  const { createV3Engine } = await import('./engine');
  const engine: V3Engine = createV3Engine();
  engine.addFiles(NAMES.map(jpeg));
  await settle(() => engine.snapshot().counts.measured === NAMES.length);
  const idOf = new Map(engine.snapshot().photos.map((p) => [p.name, p.id]));
  const id = (name: string) => idOf.get(`${name}.jpg`)!;
  const photo = (name: string) => engine.snapshot().photos.find((p) => p.id === id(name))!;
  const askedNames = (from: number) => screenJobs.slice(from).map((s) => s.name.replace('.jpg', ''));
  /** Answer the oldest waiting screen job, and wait until the engine has sent the next (or has none to send). */
  const answerNext = async (how: Answer, at: number) => {
    await settle(() => screenJobs.length > at);
    screenJobs[at].answer(how);
  };

  await t.test('the asked-for photo goes first, then its neighbours in order; each preview lands on its photo', async () => {
    autoAnswer = true;
    const from = screenJobs.length;
    const url = await soon(engine.screenPreview(id('p01'), [id('p02'), id('p03')]));
    assert.ok(url?.startsWith('blob:'), 'an object URL');
    assert.equal(photo('p01').screenUrl, url);
    await settle(() => !!photo('p02').screenUrl && !!photo('p03').screenUrl);
    assert.deepEqual(askedNames(from), ['p01', 'p02', 'p03']);
    assert.ok(screenJobs.slice(from).every((s) => s.worker.name === 'inflight-v3-screen'));
  });

  await t.test('a preview already held is handed back at once, with no new job', async () => {
    const from = screenJobs.length;
    assert.equal(await soon(engine.screenPreview(id('p01'))), photo('p01').screenUrl);
    assert.equal(screenJobs.length, from);
  });

  await t.test('duplicate requests share one job and one answer', async () => {
    autoAnswer = false;
    const from = screenJobs.length;
    const first = engine.screenPreview(id('p04'), [id('p05')]);
    const again = engine.screenPreview(id('p04'), [id('p05')]);
    assert.equal(again, first, 'the same promise while it is being made');
    await answerNext('blob', from);
    // p05 was queued twice; it is made once, and asking for it while queued shares that request too.
    const queuedTwice = engine.screenPreview(id('p05'), [id('p04')]);
    await answerNext('blob', from + 1);
    const [a, b] = await soon(Promise.all([first, again]));
    assert.ok(a && a === b);
    assert.ok(await soon(queuedTwice));
    await new Promise((resolve) => realSetTimeout(resolve, 20));
    assert.deepEqual(askedNames(from), ['p04', 'p05'], 'one job each');
  });

  await t.test('a new selection drops requests not started for photos no longer near it, and they resolve null', async () => {
    autoAnswer = false;
    const from = screenJobs.length;
    const running = engine.screenPreview(id('p06'), [id('p07'), id('p08')]);
    await settle(() => screenJobs.length === from + 1); // p06 started; p07 and p08 wait
    const p07 = engine.screenPreview(id('p07'), [id('p08')]); // shares p07's queued request
    // The selection moves on: p07 and p08 are no longer wanted; p09 first, then p10.
    const p09 = engine.screenPreview(id('p09'), [id('p10')]);
    assert.equal(await soon(p07), null, 'a dropped request resolves null');
    await answerNext('blob', from); // p06 finishes: the one started is not thrown away
    assert.ok(await soon(running));
    await answerNext('blob', from + 1);
    assert.ok(await soon(p09));
    await answerNext('blob', from + 2);
    await settle(() => !!photo('p10').screenUrl);
    assert.deepEqual(askedNames(from), ['p06', 'p09', 'p10'], 'the requested photo first; p07 and p08 never asked for');
    assert.equal(photo('p07').screenUrl ?? null, null);
    assert.equal(photo('p08').screenUrl ?? null, null);
  });

  await t.test('a photo already queued as a neighbour moves to the front when it is asked for', async () => {
    autoAnswer = false;
    const from = screenJobs.length;
    const p11 = engine.screenPreview(id('p11'), [id('p07'), id('p08')]);
    await settle(() => screenJobs.length === from + 1); // p11 started; p07, p08 queued in that order
    const p08 = engine.screenPreview(id('p08'), [id('p07')]);
    await answerNext('blob', from);
    await answerNext('blob', from + 1);
    await answerNext('blob', from + 2);
    assert.ok(await soon(p11));
    assert.ok(await soon(p08));
    await settle(() => !!photo('p07').screenUrl);
    assert.deepEqual(askedNames(from), ['p11', 'p08', 'p07']);
  });

  await t.test('past eight held, the least recently used is let go and its photo shows the thumbnail again', async () => {
    autoAnswer = true;
    // Held so far, oldest use first: p02 p03 p01 p04 p05 p06 p09 p10 p11 p08 p07 (minus what was already let go).
    const held = () => engine.snapshot().photos.filter((p) => p.screenUrl).map((p) => p.name.replace('.jpg', ''));
    assert.equal(held().length, 8, 'eight held: the limit, no more');
    for (const gone of ['p01', 'p02', 'p03']) assert.equal(photo(gone).screenUrl, null, `${gone} let go`);
    assert.ok(photo('p01').thumbUrl, 'the thumbnail is still there to show');
    const before = photo('p04').screenUrl!;
    await soon(engine.screenPreview(id('p12')));
    assert.equal(held().length, 8);
    assert.equal(photo('p04').screenUrl, null, 'the oldest left is let go next');
    assert.ok(photo('p12').screenUrl);
    // Asking for it again makes a new one.
    const from = screenJobs.length;
    const again = await soon(engine.screenPreview(id('p04')));
    assert.ok(again && again !== before);
    assert.deepEqual(askedNames(from), ['p04']);
  });

  await t.test('a photo with no mid preview inside resolves null and is never asked for again', async () => {
    autoAnswer = false;
    const from = screenJobs.length;
    const none = engine.screenPreview(id('p01'));
    await answerNext('none', from);
    assert.equal(await soon(none), null);
    assert.equal(photo('p01').screenUrl, null, 'the thumbnail stays');
    assert.equal(await soon(engine.screenPreview(id('p01'))), null);
    assert.equal(screenJobs.length, from + 1, 'not asked again');
  });

  await t.test('a time-out resolves null, stops the worker, and the photo can be asked for again', async () => {
    autoAnswer = false;
    shortLimit = true;
    const from = screenJobs.length;
    const late = engine.screenPreview(id('p02'));
    await answerNext('hang', from);
    assert.equal(await soon(late), null);
    shortLimit = false;
    assert.equal(screenJobs[from].worker.terminated, true, 'the stuck worker is stopped');
    const retry = engine.screenPreview(id('p02'));
    await answerNext('blob', from + 1);
    assert.ok(await soon(retry), 'not remembered as "none"');
    assert.notEqual(screenJobs[from + 1].worker, screenJobs[from].worker, 'a fresh worker');
  });

  await t.test('a worker error resolves null, and the photo can be asked for again', async () => {
    autoAnswer = false;
    const from = screenJobs.length;
    const failed = engine.screenPreview(id('p03'));
    await answerNext('error', from);
    assert.equal(await soon(failed), null);
    assert.equal(screenJobs[from].worker.terminated, true);
    const retry = engine.screenPreview(id('p03'));
    await answerNext('blob', from + 1);
    assert.ok(await soon(retry), 'not remembered as "none"');
  });

  await t.test('clearing drops waiting requests (null) and every preview', async () => {
    autoAnswer = false;
    const from = screenJobs.length;
    const running = engine.screenPreview(id('p05'), [id('p06')]);
    await settle(() => screenJobs.length === from + 1);
    const waiting = engine.screenPreview(id('p06'), [id('p05')]);
    engine.clear();
    assert.equal(await soon(waiting), null);
    screenJobs[from].answer('blob');
    assert.equal(await soon(running), null, 'a photo cleared away gets no preview');
    assert.equal(screenJobs.length, from + 1, 'nothing more asked for');
  });

  engine.dispose();
});
