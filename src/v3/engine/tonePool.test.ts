import assert from 'node:assert/strict';
import test from 'node:test';
import { applyToneRgb16, type Rgb16Image } from '../../core/master16';
import type { PhotoEdit } from '../../core/photoEdits';
import { renderWorking, renderWorkingSplit, type StageCache } from './stagedRender';
import { ownDenoiseRgb16, ownDenoiseRgb16Parallel, runTileTask } from '../../core/ownDenoiseImage';
import { MAX_HELPERS, portHelper, SPLIT_MIN_PIXELS, TonePool, tonePoolSize, toneBands, type HelperRequest, type ToneHelper, type ToneReply } from './tonePool';

const RECIPE: PhotoEdit = { exposure: 0.6, warmth: 0.1, colour: 0.15, shadows: 0.4, highlights: -0.3, rolloff: 0.5, vibrance: 0.2 };

function noisy(pixels: number, seed = 99): Uint16Array {
  const data = new Uint16Array(pixels * 3);
  let s = seed;
  for (let i = 0; i < data.length; i += 1) { s = (s * 1103515245 + 12345) >>> 0; data[i] = s >>> 16; }
  return data;
}

/** A helper run in this thread, answering on the next turn (as a worker would), or failing when asked. */
function fakeHelper(mode: 'ok' | 'error-reply' | 'crash' | 'silent' | 'unreadable' = 'ok'): ToneHelper & { jobs: number; probes: number; ended: boolean } {
  const listeners: {
    message: ((event: MessageEvent<ToneReply>) => void)[]; error: ((event: Event) => void)[]; messageerror: ((event: Event) => void)[];
  } = { message: [], error: [], messageerror: [] };
  const helper = {
    jobs: 0,
    probes: 0,
    ended: false,
    postMessage(message: HelperRequest) {
      if ('probe' in message) helper.probes += 1; else helper.jobs += 1;
      if (mode === 'silent') return;
      setTimeout(() => {
        if (mode === 'unreadable') { for (const l of listeners.messageerror) l(new Event('messageerror')); return; }
        if (mode === 'crash') { for (const l of listeners.error) l(new Event('error')); return; }
        if (mode === 'error-reply') { for (const l of listeners.message) l({ data: { job: message.job, error: 'no' } } as MessageEvent<ToneReply>); return; }
        let buffer: ArrayBuffer;
        if ('probe' in message) buffer = new ArrayBuffer(0);
        else if ('tile' in message) buffer = runTileTask(message.tile).buffer as ArrayBuffer;
        else { applyToneRgb16(new Uint16Array(message.buffer), message.edit); buffer = message.buffer; }
        for (const l of listeners.message) l({ data: { job: message.job, buffer } } as MessageEvent<ToneReply>);
      }, 0);
    },
    addEventListener(type: 'message' | 'error' | 'messageerror', listener: never) { (listeners[type] as unknown[]).push(listener); },
    terminate() { helper.ended = true; },
  };
  return helper;
}

test('tone helpers for the rendering lane while editing alone: from the core budget (src/core/v3LaneBudget.ts), at most three', () => {
  // The screen keeps 1 core below 8 cores and 2 from 8; the two edit lanes are threads themselves; the rest renders.
  assert.equal(tonePoolSize(1), 0);
  assert.equal(tonePoolSize(2), 0);
  assert.equal(tonePoolSize(4), 1);
  assert.equal(tonePoolSize(6), 3);
  assert.equal(tonePoolSize(8), 3);
  assert.equal(tonePoolSize(10), 3);
  assert.equal(tonePoolSize(16), MAX_HELPERS);
  assert.equal(tonePoolSize(undefined), 1); // counted as 4 cores
  assert.equal(tonePoolSize(Number.NaN), 1);
});

test('resize takes effect at the next tone pass: extra helpers are let go, new ones made, the pixels the same', async () => {
  const pixels = SPLIT_MIN_PIXELS + 17;
  const source = noisy(pixels, 11);
  const whole = source.slice();
  applyToneRgb16(whole, RECIPE);
  const made: ReturnType<typeof fakeHelper>[] = [];
  const pool = new TonePool(3, () => { const h = fakeHelper(); made.push(h); return h; });
  let data = source.slice();
  await pool.tone(data, RECIPE);
  assert.deepEqual(data, whole);
  assert.equal(made.length, 3);
  // Shrink: nothing is stopped until the next pass begins.
  pool.resize(1);
  assert.equal(made.filter((h) => h.ended).length, 0);
  data = source.slice();
  await pool.tone(data, RECIPE);
  assert.deepEqual(data, whole);
  assert.deepEqual(made.map((h) => h.ended), [false, true, true]);
  assert.deepEqual(made.map((h) => h.jobs), [2, 1, 1]);
  // Grow again: new helpers are made for the next pass.
  pool.resize(2);
  data = source.slice();
  await pool.tone(data, RECIPE);
  assert.deepEqual(data, whole);
  assert.equal(made.length, 4);
  assert.deepEqual(made.map((h) => h.jobs), [3, 1, 1, 1]);
  // None at all: toned here alone.
  pool.resize(0);
  data = source.slice();
  await pool.tone(data, RECIPE);
  assert.deepEqual(data, whole);
  assert.deepEqual(made.map((h) => h.ended), [true, true, true, true]);
  // Before the first pass a resize only changes how many are made.
  let started = 0;
  const lazy = new TonePool(3, () => { started += 1; return fakeHelper(); });
  lazy.resize(1);
  await lazy.tone(source.slice(), RECIPE);
  assert.equal(started, 1);
});

test('tone bands cover every pixel once, in order, as even as can be', () => {
  for (const [pixels, parts] of [[10, 3], [1_000_001, 4], [5, 8], [7, 1]] as const) {
    const bands = toneBands(pixels, parts);
    assert.equal(bands[0][0], 0);
    assert.equal(bands.at(-1)![1], pixels);
    for (let i = 1; i < bands.length; i += 1) assert.equal(bands[i][0], bands[i - 1][1]);
    const sizes = bands.map(([a, b]) => b - a);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
  }
});

test('a split tone pass gives the same samples as one pass, and helpers that fail are toned here instead', async () => {
  const pixels = SPLIT_MIN_PIXELS + 1234;
  const source = noisy(pixels);
  const whole = source.slice();
  applyToneRgb16(whole, RECIPE);
  for (const modes of [['ok', 'ok', 'ok'], ['ok', 'error-reply', 'crash']] as const) {
    const helpers = modes.map((mode) => fakeHelper(mode));
    let made = 0;
    const pool = new TonePool(helpers.length, () => helpers[made++]);
    const data = source.slice();
    await pool.tone(data, RECIPE);
    assert.deepEqual(data, whole, modes.join(','));
    assert.ok(helpers.every((h) => h.jobs === 1), 'each helper had one band');
  }
  // Small pictures are toned in one pass, with no helper started.
  let started = 0;
  const small = new TonePool(3, () => { started += 1; return fakeHelper(); });
  const few = noisy(1000);
  const expected = few.slice();
  applyToneRgb16(expected, RECIPE);
  await small.tone(few, RECIPE);
  assert.deepEqual(few, expected);
  assert.equal(started, 0);
});

test('a helper that never answers, or whose reply cannot be read, is let go and its band toned here', async () => {
  const pixels = SPLIT_MIN_PIXELS + 99;
  const source = noisy(pixels, 5);
  const whole = source.slice();
  applyToneRgb16(whole, RECIPE);
  const helpers = [fakeHelper('silent'), fakeHelper('unreadable'), fakeHelper('ok')];
  let made = 0;
  const pool = new TonePool(helpers.length, () => helpers[made++], 50);
  const data = source.slice();
  const began = Date.now();
  await pool.tone(data, RECIPE);
  assert.ok(Date.now() - began < 5_000, 'the silent helper did not hold the render');
  assert.deepEqual(data, whole);
  assert.equal(helpers[0].ended, true);
  assert.equal(helpers[1].ended, true);
  assert.equal(helpers[2].ended, false);
  // The next render uses only the helper still working.
  const again = source.slice();
  await pool.tone(again, RECIPE);
  assert.deepEqual(again, whole);
  assert.deepEqual(helpers.map((h) => h.jobs), [1, 1, 2]);
});

test('a render with its tone pass split equals the one-thread render value for value', async () => {
  const width = 900, height = 500;
  const picture: Rgb16Image = { width, height, data: noisy(width * height, 7) };
  const recipe: PhotoEdit = { ...RECIPE, dehaze: 0.2, texture: 0.3 };
  const one = renderWorking(new Map() as StageCache, 'a', picture, recipe);
  const helpers = [fakeHelper(), fakeHelper()];
  let made = 0;
  const pool = new TonePool(2, () => helpers[made++]);
  const split = await renderWorkingSplit(new Map() as StageCache, 'a', picture, recipe, (data, r) => pool.tone(data, r));
  assert.deepEqual(split.data, one.data);
});

/** A noisy 16-bit chart a little over one 512 px denoise tile each way, so seams and halos are exercised. */
async function noisyChart16(width: number, height: number): Promise<Rgb16Image> {
  const { addSensorNoise, makeChart, toRgba8 } = await import('../../core/denoiseEvalScene');
  const chart = makeChart(256).image, big = { width, height, data: new Float32Array(width * height * 3) };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) big.data[(y * width + x) * 3 + c] = chart.data[((y % 256) * 256 + (x % 256)) * 3 + c];
  const rgba = toRgba8(addSensorNoise(big, { iso: 6400, seed: 5 })), data = new Uint16Array(width * height * 3);
  for (let p = 0; p < width * height; p++) for (let c = 0; c < 3; c++) data[p * 3 + c] = rgba[p * 4 + c] * 257;
  return { width, height, data };
}

test('the own denoise\'s tiles on the tone helpers give the one-thread samples, and a failing helper\'s tiles are done here', async () => {
  const image = await noisyChart16(700, 560);
  const options = { strength: 0.8, guard: true };
  const one = ownDenoiseRgb16(image, options).data;
  for (const modes of [['ok', 'ok', 'ok'], ['ok', 'error-reply', 'crash']] as const) {
    const helpers = modes.map((mode) => fakeHelper(mode));
    let made = 0;
    const pool = new TonePool(helpers.length, () => helpers[made++]);
    const threads = await pool.denoiseTiles();
    assert.ok(threads, modes.join(','));
    // The calling thread takes tiles too; a helper that crashed is not counted.
    assert.equal(threads.concurrency, modes.filter((m) => m !== 'crash').length + 1, modes.join(','));
    const pooled = await ownDenoiseRgb16Parallel(image, { ...options, ...threads });
    assert.deepEqual(pooled.data, one, modes.join(','));
    assert.ok(helpers[0].jobs > 0, 'a working helper took tiles');
    if (modes[2] === 'crash') assert.equal(helpers[2].jobs, 0, 'a helper that crashed is given no tiles');
  }
});

test('own denoise tiles: no helpers, or helpers that cannot start or never answer, means one thread with no long wait', async () => {
  let started = 0;
  assert.equal(await new TonePool(0, () => { started += 1; return fakeHelper(); }).denoiseTiles(), null);
  assert.equal(started, 0, 'no spare cores: no helper started');
  assert.equal(await new TonePool(2, () => { throw new Error('workers cannot be started here'); }).denoiseTiles(), null);
  // A worker started from a worker that silently cannot load (the packaged desktop app, src/core/ortThreads.ts).
  const silent = [fakeHelper('silent'), fakeHelper('silent')];
  let made = 0;
  const pool = new TonePool(2, () => silent[made++], 50, 30);
  const began = Date.now();
  assert.equal(await pool.denoiseTiles(), null);
  assert.ok(Date.now() - began < 2_000, 'the probe did not hold the export');
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.ok(silent.every((h) => h.ended), 'helpers that never answer are let go');
  assert.equal(await pool.denoiseTiles(), null);
  assert.deepEqual(silent.map((h) => h.probes), [1, 1], 'helpers let go are not asked again');
});

test('helpers the page started, reached through ports (the app shells): the same samples, and a port let go is used again', async () => {
  // Each "page-started helper" answers on its end of a channel exactly as toneWorker.ts does.
  const channels = Array.from({ length: 3 }, () => new MessageChannel());
  const answered: number[] = [0, 0, 0];
  channels.forEach((channel, i) => {
    channel.port1.onmessage = (event: MessageEvent<HelperRequest>) => {
      const request = event.data;
      answered[i] += 1;
      let reply: ToneReply;
      if ('probe' in request) reply = { job: request.job, buffer: new ArrayBuffer(0) };
      else if ('tile' in request) reply = { job: request.job, buffer: runTileTask(request.tile).buffer as ArrayBuffer };
      else { applyToneRgb16(new Uint16Array(request.buffer), request.edit); reply = { job: request.job, buffer: request.buffer }; }
      channel.port1.postMessage(reply, 'buffer' in reply ? [reply.buffer] : []);
    };
  });
  const free = channels.map((c) => c.port2);
  const given: MessagePort[] = [];
  const pool = new TonePool(3, () => {
    const port = free.pop();
    if (!port) throw new Error('no helper');
    given.push(port);
    return portHelper(port, (back) => free.push(back));
  });
  try {
    const data = noisy(SPLIT_MIN_PIXELS * 2);
    const expected = data.slice();
    applyToneRgb16(expected, RECIPE);
    await pool.tone(data, RECIPE);
    assert.deepEqual(data, expected, 'toned on the page-started helpers, value for value');
    assert.ok(answered.every((n) => n >= 1), `every helper took a band (${answered.join(', ')})`);
    // Fewer helpers: those let go hand their ports back; more again: the same ports are used, still exact.
    pool.resize(1);
    await pool.tone(noisy(SPLIT_MIN_PIXELS * 2), RECIPE);
    assert.equal(free.length, 2, 'two ports handed back');
    pool.resize(3);
    const again = noisy(SPLIT_MIN_PIXELS * 2, 7);
    const want = again.slice();
    applyToneRgb16(want, RECIPE);
    await pool.tone(again, RECIPE);
    assert.deepEqual(again, want);
    assert.equal(free.length, 0, 'the ports were used again');
    // The own denoise's tiles go to them too.
    assert.ok(await pool.denoiseTiles(), 'denoise tiles are offered on the port helpers');
  } finally {
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  }
});
