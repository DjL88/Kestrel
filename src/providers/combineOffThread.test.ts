import test from 'node:test';
import assert from 'node:assert/strict';
import { combineOffThread, runCombine, type CombineFrame, type CombineMessage, type CombineRequest, type CombineWorkerLike } from './combineOffThread.ts';
import { readPng16 } from '../core/png16.ts';

// Synthetic frames only, in the RAW develop's layout (u32 width, u32 height, RGB16), so no browser decoder is needed:
// a sweep cut from one seeded texture (a panorama), and a focus bracket of one texture, each frame sharp in one third.

function prng(seed: number) {
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
}

/** RGB 0..1, random rectangles on grey, lightly blurred (as tests/v2-panorama.spec.ts draws its sweep). */
function texture(width: number, height: number, seed: number, rects: number): Float32Array {
  const rand = prng(seed);
  const t = new Float32Array(width * height * 3).fill(0.45);
  for (let r = 0; r < rects; r += 1) {
    const x0 = Math.floor(rand() * width), y0 = Math.floor(rand() * height), w = 3 + Math.floor(rand() * 16), h = 3 + Math.floor(rand() * 16);
    const col = [rand(), rand(), rand()];
    for (let y = y0; y < Math.min(height, y0 + h); y += 1) for (let x = x0; x < Math.min(width, x0 + w); x += 1) for (let c = 0; c < 3; c += 1) t[(y * width + x) * 3 + c] = col[c];
  }
  return blur(t, width, height, 1);
}

function blur(t: Float32Array, width: number, height: number, radius: number): Float32Array {
  const out = new Float32Array(t.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) for (let c = 0; c < 3; c += 1) {
    let s = 0, n = 0;
    for (let dy = -radius; dy <= radius; dy += 1) for (let dx = -radius; dx <= radius; dx += 1) {
      const yy = Math.min(height - 1, Math.max(0, y + dy)), xx = Math.min(width - 1, Math.max(0, x + dx));
      s += t[(yy * width + xx) * 3 + c]; n += 1;
    }
    out[(y * width + x) * 3 + c] = s / n;
  }
  return out;
}

/** A crop of an RGB 0..1 picture as a develop buffer. */
function develop(t: Float32Array, tw: number, x0: number, width: number, height: number): CombineFrame {
  const buffer = new ArrayBuffer(8 + width * height * 6);
  const view = new DataView(buffer);
  view.setUint32(0, width, true); view.setUint32(4, height, true);
  const data = new Uint16Array(buffer, 8, width * height * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) for (let c = 0; c < 3; c += 1) {
    data[(y * width + x) * 3 + c] = Math.round(65535 * Math.min(1, Math.max(0, t[(y * tw + x0 + x) * 3 + c])));
  }
  return { kind: 'rgb16', buffer };
}

const W = 300, H = 200, SHIFT = 180;
const sources = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `frame_${i + 1}.nef`, key: `frame_${i + 1}.nef:1` }));

function sweep(): CombineRequest {
  const scene = texture(W + SHIFT * 2, H, 2468, 900);
  return {
    how: 'panorama', frames: [0, 1, 2].map((i) => develop(scene, W + SHIFT * 2, i * SHIFT, W, H)),
    sources: sources(3), devicePixels: 120_000_000, createdAt: 1,
  };
}

function bracket(): CombineRequest {
  const sharp = texture(W, H, 12345, 1400);
  const soft = blur(sharp, W, H, 4);
  const frames = [0, 1, 2].map((i) => {
    const mix = new Float32Array(sharp.length);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const inThird = x >= (i * W) / 3 && x < ((i + 1) * W) / 3;
      for (let c = 0; c < 3; c += 1) mix[(y * W + x) * 3 + c] = (inThird ? sharp : soft)[(y * W + x) * 3 + c];
    }
    return develop(mix, W, 0, W, H);
  });
  return { how: 'focus-stack', frames, sources: sources(3), devicePixels: 120_000_000, createdAt: 1 };
}

/** Mean |Laplacian| of the green channel, away from the border. */
function sharpness(data: Uint16Array, width: number, height: number, stride: number): number {
  const g = (x: number, y: number) => data[(y * width + x) * stride + 1];
  let sum = 0, n = 0;
  for (let y = 8; y < height - 8; y += 1) for (let x = 8; x < width - 8; x += 1) { sum += Math.abs(4 * g(x, y) - g(x - 1, y) - g(x + 1, y) - g(x, y - 1) - g(x, y + 1)); n += 1; }
  return sum / n;
}

test('three overlapping RAW develops become one wider 16-bit PNG, cropped to real pixels, with its recipe', async () => {
  const stages = new Set<string>();
  const outcome = await runCombine(sweep(), (_, stage) => stages.add(stage));
  assert.ok(outcome.ok, `stitched (${outcome.ok ? '' : JSON.stringify(outcome.refusal)})`);
  assert.ok(outcome.width > W + SHIFT * 2 - 40 && outcome.width <= W + SHIFT * 2 + 4, `width ${outcome.width}`);
  assert.ok(outcome.height <= H && outcome.height > H - 30, `height ${outcome.height}`);
  assert.equal(outcome.sourceBits, 16);
  assert.equal(outcome.recipe.sourcePicture, 'raw-develop');
  assert.equal(outcome.recipe.generatedPixels, false);
  assert.deepEqual(outcome.recipe.sources.map((s) => s.filename), ['frame_1.nef', 'frame_2.nef', 'frame_3.nef']);
  assert.ok(outcome.keptPercent !== undefined && outcome.keptPercent >= 80 && outcome.keptPercent <= 100);
  const picture = await readPng16(new Uint8Array(await outcome.png.arrayBuffer()));
  assert.equal(picture.width, outcome.width);
  assert.equal(picture.height, outcome.height);
  assert.ok(stages.has('reading') && stages.has('saving'));
});

test('a focus bracket becomes one new photo sharper than every frame, the same size', async () => {
  const request = bracket();
  const outcome = await runCombine(request);
  assert.ok(outcome.ok, `stacked (${outcome.ok ? '' : JSON.stringify(outcome.refusal)})`);
  assert.equal(outcome.width, W);
  assert.equal(outcome.height, H);
  assert.equal(outcome.keptPercent, undefined);
  const picture = await readPng16(new Uint8Array(await outcome.png.arrayBuffer()));
  const stacked = sharpness(picture.data, W, H, 3);
  for (const frame of bracket().frames) {
    const data = new Uint16Array((frame as { buffer: ArrayBuffer }).buffer, 8, W * H * 3);
    assert.ok(stacked > sharpness(data, W, H, 3) * 1.1, 'sharper than each frame');
  }
});

test('frames of different sizes, an unreadable frame, or too much for the device: refused, nothing made', async () => {
  const mixed = sweep();
  const scene = texture(W, H + 10, 7, 300);
  mixed.frames[1] = develop(scene, W, 0, W, H + 10);
  assert.deepEqual(await runCombine(mixed), { ok: false, refusal: { reason: 'size-mismatch' } });

  const broken = sweep();
  broken.frames[2] = { kind: 'rgb16', buffer: new ArrayBuffer(12) };
  assert.deepEqual(await runCombine(broken), { ok: false, refusal: { reason: 'unreadable', frameNumber: 3 } });

  const small = sweep();
  small.devicePixels = W * H; // one frame fits, three at once do not
  assert.deepEqual(await runCombine(small), { ok: false, refusal: { reason: 'too-large' } });
});

test('photos that do not overlap are refused with the photo it is about', async () => {
  const a = texture(W, H, 1, 900), b = texture(W, H, 99, 900);
  const outcome = await runCombine({ how: 'panorama', frames: [develop(a, W, 0, W, H), develop(b, W, 0, W, H)], sources: sources(2), devicePixels: 120_000_000, createdAt: 1 });
  assert.equal(outcome.ok, false);
  if (!outcome.ok) assert.ok(['unrelated', 'ambiguous', 'too-flat'].includes(outcome.refusal.reason), outcome.refusal.reason);
});

test('Stop ends the work: the run throws and nothing is made', async () => {
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(runCombine(sweep(), undefined, stop.signal));
});

/** A worker stand-in that runs the same code in this thread, posting messages as the real one would. */
function fakeWorker(): CombineWorkerLike & { posted: unknown[] } {
  const worker: CombineWorkerLike & { posted: unknown[] } = {
    onmessage: null, onerror: null, posted: [],
    postMessage(message) {
      worker.posted.push(message);
      const reply = (data: CombineMessage) => setTimeout(() => worker.onmessage?.({ data }), 0);
      void runCombine(message as CombineRequest, (share, stage) => reply({ type: 'progress', share, stage }))
        .then((outcome) => reply({ type: 'result', outcome }), (error: Error) => reply({ type: 'error', message: error.message }));
    },
    terminate() { /* nothing to stop */ },
  };
  return worker;
}

test('off the interface thread when a worker starts; here (and said so) when it cannot', async () => {
  const progress: number[] = [];
  const worker = fakeWorker();
  const away = await combineOffThread(bracket(), { createWorker: () => worker, onProgress: (share) => progress.push(share) });
  assert.equal(away.onMainThread, false);
  assert.equal(away.outcome.ok, true);
  assert.equal(worker.posted.length, 1);
  assert.ok(progress.length > 0 && progress.every((share) => share >= 0 && share <= 1));

  const here = await combineOffThread(bracket(), { createWorker: () => { throw new Error('no workers'); } });
  assert.equal(here.onMainThread, true);
  assert.equal(here.outcome.ok, true);
});

test('Stop while the worker runs ends it at once', async () => {
  let terminated = false;
  const worker: CombineWorkerLike = { onmessage: null, onerror: null, postMessage() { /* never answers */ }, terminate() { terminated = true; } };
  const stop = new AbortController();
  const running = combineOffThread(bracket(), { createWorker: () => worker, signal: stop.signal });
  stop.abort(new DOMException('Stopped.', 'AbortError'));
  await assert.rejects(running, (error: unknown) => error instanceof DOMException && error.name === 'AbortError');
  assert.equal(terminated, true);
});
