/**
 * The edit worker itself under Node: real jobs in, real replies out. Its tone helpers (workers it starts itself) are
 * stand-ins that answer probes and own-denoise tiles on later turns, as helper threads do, so the threaded stage yields
 * to the worker's messages the way it does in a browser.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { addSensorNoise, makeChart, toRgba8 } from '../../core/denoiseEvalScene';
import { runTileTask } from '../../core/ownDenoiseImage';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import type { EditHostMessage, EditJob, EditReply } from './protocol';
import type { HelperRequest, ToneReply } from './tonePool';

const replies: EditReply[] = [];
let helpersStarted = 0;
let tilesSent = 0;

class FakeHelper {
  private readonly listeners: ((event: { data: ToneReply }) => void)[] = [];
  constructor() { helpersStarted += 1; }
  addEventListener(type: string, listener: (event: { data: ToneReply }) => void) { if (type === 'message') this.listeners.push(listener); }
  postMessage(message: HelperRequest) {
    if ('tile' in message) tilesSent += 1;
    setTimeout(() => {
      const reply: ToneReply = 'probe' in message ? { job: message.job, buffer: new ArrayBuffer(0) }
        : 'tile' in message ? { job: message.job, buffer: runTileTask(message.tile).buffer as ArrayBuffer }
          : { job: message.job, error: 'not used here' };
      for (const listener of this.listeners) listener({ data: reply });
    }, 1);
  }
  terminate() { /* nothing running */ }
}

const g = globalThis as unknown as Record<string, unknown>;
g.self = globalThis;
g.postMessage = (reply: EditReply) => { replies.push(reply); };
g.Worker = FakeHelper;
// Enough cores for tone helpers on any test machine (tonePool.ts `tonePoolSize`).
Object.defineProperty(globalThis.navigator, 'hardwareConcurrency', { value: 10, configurable: true });

const send = (message: EditJob | EditHostMessage) => (g.onmessage as (event: { data: unknown }) => void)({ data: message });

const answer = async (job: number, ms = 20_000): Promise<EditReply> => {
  const start = Date.now();
  for (;;) {
    const found = replies.find((r) => r.job === job && r.type !== 'started' && r.type !== 'progress' && r.type !== 'tile-part');
    if (found) return found;
    if (Date.now() - start > ms) throw new Error(`no answer to job ${job}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/** Once the worker says it is staging job `job`, `then` runs on a later turn: a message arriving mid-stage. */
const whenStaging = (job: number, then: () => void) => {
  const push = replies.push.bind(replies);
  replies.push = (...items: EditReply[]) => {
    for (const r of items) if (r.type === 'progress' && r.job === job && r.step === 'staging') setTimeout(then, 0);
    return push(...items);
  };
};

/** A small noisy 16-bit test chart (denoiseEvalScene.ts) in the worker's buffer format: 8-byte header, then RGB16. */
function source(): { buffer: ArrayBuffer } {
  const chart = makeChart(128).image, rgba = toRgba8(addSensorNoise(chart, { iso: 6400, seed: 11 }));
  const { width, height } = chart, buffer = new ArrayBuffer(8 + width * height * 6), view = new DataView(buffer);
  view.setUint32(0, width, true); view.setUint32(4, height, true);
  const data = new Uint16Array(buffer, 8);
  for (let p = 0; p < width * height; p++) for (let c = 0; c < 3; c++) data[p * 3 + c] = rgba[p * 4 + c] * 257 + (p % 7);
  return { buffer };
}

const recipe: PhotoEdit = { ...DEFAULT_EDIT, denoiseOwn: 0.8 };
let nextJob = 0;
const open = (id: string): number => { const job = (nextJob += 1); send({ type: 'detail-open', job, id, source: source(), recipe }); return job; };
const tile = (id: string): number => { const job = (nextJob += 1); send({ type: 'tile', job, id, recipe, rects: [{ x: 0, y: 0, width: 16, height: 16 }] }); return job; };

test('the edit worker: helpers only where the host can start them, and a cancelled 100% develop keeps nothing', async (t) => {
  await import('./editWorker');

  await t.test('a host that cannot start workers from a worker: the own denoise runs here, no helper is started', async () => {
    send({ type: 'host', nestedWorkers: false });
    const job = open('a');
    assert.equal((await answer(job)).type, 'detail-ready');
    assert.equal(helpersStarted, 0);
    assert.equal(tilesSent, 0);
    send({ type: 'forget', detailOnly: true });
  });

  await t.test('a host that can: the own denoise tiles go to the helpers', async () => {
    send({ type: 'host', nestedWorkers: true });
    const job = open('a');
    assert.equal((await answer(job)).type, 'detail-ready');
    assert.ok(helpersStarted > 0);
    assert.ok(tilesSent > 0);
    send({ type: 'forget', detailOnly: true });
  });

  await t.test('a forget that arrives while the threaded stage runs: the develop is answered superseded and nothing is kept', async () => {
    const job = nextJob + 1;
    const tilesBefore = tilesSent;
    whenStaging(job, () => send({ type: 'forget', detailOnly: true, id: 'a' }));
    assert.equal(open('a'), job);
    assert.equal((await answer(job)).type, 'superseded');
    assert.ok(tilesSent > tilesBefore, 'the forget came during the threaded stage');
    assert.equal((await answer(tile('a'))).type, 'missing', 'no full-size stage was kept');
  });

  await t.test('a forget for every photo, mid-stage, cancels it too; one for another photo does not', async () => {
    const all = nextJob + 1;
    whenStaging(all, () => send({ type: 'forget' }));
    assert.equal(open('a'), all);
    assert.equal((await answer(all)).type, 'superseded');

    const other = nextJob + 1;
    whenStaging(other, () => send({ type: 'forget', id: 'b' }));
    assert.equal(open('a'), other);
    assert.equal((await answer(other)).type, 'detail-ready');
    send({ type: 'forget' });
  });
  await t.test('native step-two detail restages a denoise lift from the kept develop, without decoding again', async () => {
    g.ImageData = class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} };
    g.createImageBitmap = async (image: { width: number; height: number }) => ({ width: image.width, height: image.height });
    const id = 'native-area', rects = [{ x: 0, y: 0, width: 16, height: 16 }];
    const area = { rects, subject: null, step: 2 };
    const runOpen = async (edit: PhotoEdit, newSource: boolean) => {
      const job = (nextJob += 1);
      send({ type: 'detail-open', id, job, recipe: edit, area, ...(newSource ? { source: source() } : {}) });
      assert.equal((await answer(job)).type, 'detail-ready');
      assert.equal(replies.some((r) => r.job === job && r.type === 'progress' && r.step === 'decoding'), newSource);
    };
    const runTile = async (edit: PhotoEdit) => {
      const job = (nextJob += 1);
      send({ type: 'tile', id, job, recipe: edit, rects, step: 2 });
      return answer(job);
    };
    try {
      const before = { ...recipe, exposure: 0.6 }, after = { ...recipe, exposure: 0.7 };
      await runOpen(before, true);
      assert.equal((await runTile(before)).type, 'tiles');
      assert.equal((await runTile(after)).type, 'missing', 'the old denoise stage cannot paint as the current one');
      await runOpen(after, false);
      const reply = await runTile(after);
      assert.equal(reply.type, 'tiles');
      if (reply.type === 'tiles') {
        assert.deepEqual(reply.tiles.map(({ rect, bitmap }) => [rect, bitmap.width, bitmap.height]), [[rects[0], 8, 8]]);
      }
    } finally {
      send({ type: 'forget', detailOnly: true, id });
      delete g.ImageData;
      delete g.createImageBitmap;
    }
  });

  await t.test('the first transferable arrives while the second bitmap is still being made', async () => {
    const id = 'stream';
    assert.equal((await answer(open(id))).type, 'detail-ready');
    g.ImageData = class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} };
    let conversions = 0;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    g.createImageBitmap = async (image: { width: number; height: number }) => {
      if (++conversions === 2) await held;
      return { width: image.width, height: image.height };
    };
    const rects = [{ x: 32, y: 0, width: 16, height: 16 }, { x: 0, y: 0, width: 16, height: 16 }];
    const job = (nextJob += 1);
    const parts = () => replies.filter((r): r is Extract<EditReply, { type: 'tile-part' }> => r.job === job && r.type === 'tile-part');
    try {
      send({ type: 'tile', id, job, recipe, rects, stream: true });
      const start = Date.now();
      while (conversions < 2 && Date.now() - start < 2000) await new Promise((resolve) => setTimeout(resolve, 5));
      assert.deepEqual(parts().map((part) => part.rect), [rects[0]]);
      assert.equal(replies.some((reply) => reply.job === job && reply.type === 'tiles'), false);
      release();
      const terminal = await answer(job);
      assert.equal(terminal.type, 'tiles');
      if (terminal.type === 'tiles') assert.deepEqual(terminal.tiles, []);
      assert.deepEqual(parts().map((part) => part.rect), rects);
    } finally {
      release();
      send({ type: 'forget', detailOnly: true, id });
      delete g.ImageData;
      delete g.createImageBitmap;
    }
  });

});
