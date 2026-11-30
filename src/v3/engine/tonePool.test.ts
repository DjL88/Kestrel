import assert from 'node:assert/strict';
import test from 'node:test';
import { applyToneRgb16, type Rgb16Image } from '../../core/master16';
import type { PhotoEdit } from '../../core/photoEdits';
import { renderWorking, renderWorkingSplit, type StageCache } from './stagedRender';
import { MAX_HELPERS, SPLIT_MIN_PIXELS, TonePool, tonePoolSize, toneBands, type ToneHelper, type ToneReply, type ToneRequest } from './tonePool';

const RECIPE: PhotoEdit = { exposure: 0.6, warmth: 0.1, colour: 0.15, shadows: 0.4, highlights: -0.3, rolloff: 0.5, vibrance: 0.2 };

function noisy(pixels: number, seed = 99): Uint16Array {
  const data = new Uint16Array(pixels * 3);
  let s = seed;
  for (let i = 0; i < data.length; i += 1) { s = (s * 1103515245 + 12345) >>> 0; data[i] = s >>> 16; }
  return data;
}

/** A helper run in this thread, answering on the next turn (as a worker would), or failing when asked. */
function fakeHelper(mode: 'ok' | 'error-reply' | 'crash' | 'silent' | 'unreadable' = 'ok'): ToneHelper & { jobs: number; ended: boolean } {
  const listeners: {
    message: ((event: MessageEvent<ToneReply>) => void)[]; error: ((event: Event) => void)[]; messageerror: ((event: Event) => void)[];
  } = { message: [], error: [], messageerror: [] };
  const helper = {
    jobs: 0,
    ended: false,
    postMessage(message: ToneRequest) {
      helper.jobs += 1;
      if (mode === 'silent') return;
      setTimeout(() => {
        if (mode === 'unreadable') { for (const l of listeners.messageerror) l(new Event('messageerror')); return; }
        if (mode === 'crash') { for (const l of listeners.error) l(new Event('error')); return; }
        if (mode === 'error-reply') { for (const l of listeners.message) l({ data: { job: message.job, error: 'no' } } as MessageEvent<ToneReply>); return; }
        applyToneRgb16(new Uint16Array(message.buffer), message.edit);
        for (const l of listeners.message) l({ data: { job: message.job, buffer: message.buffer } } as MessageEvent<ToneReply>);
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
