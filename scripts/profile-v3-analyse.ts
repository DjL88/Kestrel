#!/usr/bin/env -S npx tsx
/**
 * Where the V3 edit worker's `analyse` (src/v3/engine/editWorker.ts) spends its time, part by part, on one photo.
 *
 *   npx tsx scripts/profile-v3-analyse.ts <photo> [--screen 2560x1440] [--runs 1] [--iso 400] [--helpers 0] [--each]
 *
 * <photo> is a RAW (developed here once with the app's WebAssembly half develop, `develop16Half`, the picture an edit is
 * handed; the result is kept beside it as <photo>.half.rgb16 for later runs) or a 16-bit picture in
 * `kestrel_raw::rgb16_bytes` layout plus --full WxH. Every step is the worker's own code, in the worker's order.
 * --iso: the photo's ISO as Auto reads it (Auto adds the own denoise from ISO 800).
 * --helpers N: the "after" stage as the edit worker runs it (stagedRender.ts `stageOfThreaded`), its own denoise's tiles
 * on N helper threads plus this one, as the tone pool does (tonePool.ts `denoiseTiles`; at most 3 per lane in the app);
 * 0 is one thread. The threaded stage is also checked against the one-thread stage, sample by sample.
 * --runs N averages N runs; --each prints every run (later runs have warm helpers, as the app's long-lived pool does).
 * JPEG encoding (OffscreenCanvas in the worker) is not available in Node and is reported as not timed.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { instantiateRawWasm } from '../src/providers/wasiShim';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { runTileTask, type TileRunner, type TileTask } from '../src/core/ownDenoiseImage';
import { performance } from 'node:perf_hooks';
import {
  applyToneRgb16, editStageRgb16, editStageRgb16Threaded, finishAfterToneRgb16, finishBeforeToneRgb16, parseRgb16, rgb16ToRgba, shrinkRgb16, type Rgb16Image,
} from '../src/core/master16';
import { DEFAULT_EDIT, type PhotoEdit } from '../src/core/photoEdits';
import { findSubjectClassical } from '../src/core/classicalSubject';
import { autoDevelop, recipeAtStrength } from '../src/core/autoDevelop';
import { pureWhiteShare } from '../src/core/highlightRecovery';
import { workingEdgeFor } from '../src/v3/engine/rawSource';
import { eyeInSubject } from '../src/v3/engine/eyePoint';
import { lensCentre, DEFAULT_FRAMING } from '../src/core/photoFraming';
import { ownDenoiseStrength } from '../src/core/noiseReduction';

// A helper thread: denoise tiles as the tone helpers do (toneWorker.ts), and nothing else.
if (!isMainThread) {
  parentPort!.on('message', (task: TileTask) => { const out = runTileTask(task); parentPort!.postMessage(out, [out.buffer as ArrayBuffer]); });
}

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--')) ?? '';
if (isMainThread && !file) { console.error('usage: profile-v3-analyse.ts <photo> [--screen WxH] [--runs N] [--iso N] [--helpers N] [--each]'); process.exit(2); }
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const [sw, sh] = (opt('screen') ?? '2560x1440').split('x').map(Number);
const runs = Number(opt('runs') ?? 1);
const iso = Number(opt('iso') ?? 400);
const helperCount = Number(opt('helpers') ?? 0);
const each = args.includes('--each');

/** N helper threads and this one, as tonePool.ts `denoiseTiles` shares tiles: a free helper takes the next, else this thread. */
function helperPool(n: number): { runner: TileRunner; concurrency: number; close(): void } {
  const helpers = Array.from({ length: n }, () => new Worker(new URL(import.meta.url)));
  const idle = [...helpers];
  const runner: TileRunner = async (task) => {
    const helper = idle.pop();
    if (!helper) { await new Promise((resolve) => setTimeout(resolve, 0)); return runTileTask(task); }
    const out = await new Promise<Uint16Array>((resolve) => { helper.once('message', (data: Uint16Array) => resolve(new Uint16Array(data.buffer))); helper.postMessage(task); });
    idle.push(helper);
    return out;
  };
  return { runner, concurrency: n + 1, close: () => { for (const h of helpers) void h.terminate(); } };
}
const pool = isMainThread && helperCount > 0 ? helperPool(helperCount) : null;

const times = new Map<string, number[]>();
async function time<T>(name: string, fn: () => T | Promise<T>): Promise<T> {
  const t = performance.now();
  const out = await fn();
  const list = times.get(name) ?? [];
  if (each) console.log(`  run: ${(performance.now() - t).toFixed(0)} ms ${name}`);
  list.push(performance.now() - t);
  times.set(name, list);
  return out;
}
const copy = (p: Rgb16Image): Rgb16Image => ({ width: p.width, height: p.height, data: p.data.slice() });

/** The render the worker does twice (before, after): stage on a copy, then dehaze/capture detail, tone, the rest. */
async function render(label: string, work: Rgb16Image, recipe: PhotoEdit) {
  const out = await time(`${label}: copy`, () => copy(work));
  const lens = lensCentre(out.width, out.height, DEFAULT_FRAMING, 0);
  await time(`${label}: stage (lens, fringe, heal, own denoise ${ownDenoiseStrength(recipe).toFixed(2)}, chroma/luma denoise)${pool ? `, ${helperCount} helpers` : ''}`,
    () => (pool ? editStageRgb16Threaded(out, recipe, lens, async () => pool) : editStageRgb16(out, recipe, lens)));
  await time(`${label}: finish before tone (dehaze, capture detail)`, () => finishBeforeToneRgb16(out, recipe));
  await time(`${label}: tone and colour`, () => applyToneRgb16(out.data, recipe));
  await time(`${label}: finish after tone (detail, masks, finishing)`, () => finishAfterToneRgb16(out, recipe));
  await time(`${label}: to 8-bit RGBA`, () => rgb16ToRgba(out));
}

if (isMainThread) {
  let bytes: Uint8Array;
  let full: { width: number; height: number };
  if (file.endsWith('.rgb16')) {
    bytes = readFileSync(file);
    const [fw, fh] = (opt('full') ?? '').split('x').map(Number);
    full = { width: fw, height: fh };
  } else {
    const cached = `${file}.half.rgb16`;
    const sizeFile = `${cached}.json`;
    if (!existsSync(cached)) {
      const raw = await instantiateRawWasm(new WebAssembly.Module(readFileSync('src/assets/wasm/kestrel_raw.wasm')));
      const t = performance.now();
      const half = raw.develop16Half(readFileSync(file));
      console.log(`(setup) WebAssembly half develop, one thread: ${(performance.now() - t).toFixed(0)} ms`);
      writeFileSync(cached, half.picture);
      writeFileSync(sizeFile, JSON.stringify(half.fullSize));
    }
    bytes = readFileSync(cached);
    full = JSON.parse(readFileSync(sizeFile, 'utf8'));
  }
  for (let run = 0; run < runs; run += 1) {
    const all = performance.now();
    const half = await time('parse the 16-bit half develop', () => parseRgb16(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer));
    const pixels = full;
    const edge = workingEdgeFor(pixels, { width: sw, height: sh });
    const work = await time(`shrink to the working copy (${edge} px)`, () => shrinkRgb16(half, edge));
    const small = await time('shrink to 1024 px', () => shrinkRgb16(work, 1024));
    const rgba = await time('1024 px to 8-bit', () => rgb16ToRgba(small));
    const found = await time('classical subject', () => { try { return findSubjectClassical({ rgba, width: small.width, height: small.height, focusBox: null }); } catch { return null; } });
    const result = await time('Auto (measure and recipe)', () => autoDevelop({ rgba, width: small.width, height: small.height, iso, subject: found }));
    await time('eye in subject', () => (found ? eyeInSubject(rgba, small.width, small.height, found, { detectorBox: null, focusBox: null }) : null));
    await time('pure-white share', () => pureWhiteShare(work));
    const recipe = recipeAtStrength(result.recipe, 1);
    await render('before (default edit)', work, DEFAULT_EDIT);
    await render('after (Auto recipe)', work, recipe);
    if (pool && run === 0) {
      // The threaded stage is the one-thread stage, value for value (ownDenoiseImage.ts): checked on this photo.
      const one = copy(work), many = copy(work), lens = lensCentre(work.width, work.height, DEFAULT_FRAMING, 0);
      editStageRgb16(one, recipe, lens);
      await editStageRgb16Threaded(many, recipe, lens, async () => pool);
      let differ = 0;
      for (let i = 0; i < one.data.length; i += 1) if (one.data[i] !== many.data[i]) differ += 1;
      console.log(`threaded stage vs one thread: ${differ} of ${one.data.length} samples differ`);
    }
    const total = performance.now() - all;
    (times.get('TOTAL') ?? times.set('TOTAL', []).get('TOTAL')!).push(total);
    if (run === 0) {
      console.log(`ISO ${iso}; photo ${pixels.width} x ${pixels.height}, half ${half.width} x ${half.height}, working ${work.width} x ${work.height}, screen ${sw} x ${sh}`);
      console.log(`Auto recipe: own denoise ${ownDenoiseStrength(recipe).toFixed(2)}, verdict ${result.verdict}; recipe keys: ${Object.keys(recipe).filter((k) => JSON.stringify((recipe as unknown as Record<string, unknown>)[k]) !== JSON.stringify((DEFAULT_EDIT as unknown as Record<string, unknown>)[k])).join(', ')}`);
    }
  }
  const rows = [...times.entries()].map(([name, list]) => ({ name, ms: list.reduce((a, b) => a + b, 0) / list.length }));
  const total = rows.find((r) => r.name === 'TOTAL')!.ms;
  for (const r of rows) console.log(`${r.ms.toFixed(0).padStart(7)} ms  ${r.name === 'TOTAL' ? '     ' : `${(100 * r.ms / total).toFixed(0).padStart(3)} %`}  ${r.name}`);
  console.log('not timed: two JPEG encodes (before, after) and the mask overlay (OffscreenCanvas, not in Node)');
  pool?.close();
}
