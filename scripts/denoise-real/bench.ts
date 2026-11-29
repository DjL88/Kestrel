/**
 * Speed and regression bench for the own denoise core on a synthetic noisy frame (no photos needed).
 *   npx tsx scripts/denoise-real/bench.ts [--mp 8] [--strength 0.5] [--threads 4] [--save <file>] [--compare <file>]
 * Prints wall time per variant and, with --compare, how far the result is from a saved reference (max and mean code difference in 16-bit units, share of pixels changed).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createTilePool } from './pool';
import { ownDenoiseRgb16, ownDenoiseRgb16Parallel } from '../../src/core/ownDenoiseImage';
import { estimateNoiseModelFrom } from '../../src/core/ownDenoise';
import { decodeSrgb16, encodeSrgb16 } from '../../src/core/linearRgb16';
import { gaussian, rng } from '../../src/core/denoiseEvalScene';

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const mp = Number(arg('mp') ?? 8), strength = Number(arg('strength') ?? 0.5);
const width = Math.round(Math.sqrt(mp * 1e6 * 1.5)), height = Math.round(width / 1.5);

/** Gradient + edges + fine texture, with shot and read noise at a high-ISO level. */
export function syntheticFrame(width: number, height: number, noisy = true) {
  const random = rng(11), data = new Uint16Array(width * height * 3), peak = 400, read = 6;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const edge = (Math.floor(x / 160) + Math.floor(y / 120)) % 2 ? 0.08 : 0;
    const tex = 0.03 * Math.sin(x * 0.9) * Math.sin(y * 0.7);
    const base = 0.04 + 0.5 * (x / width) * (0.4 + 0.6 * y / height) + edge + tex;
    for (let c = 0; c < 3; c++) {
      const lin = Math.max(0, base * (c === 1 ? 1 : 0.8)), e = lin * peak;
      const sample = noisy ? e + Math.sqrt(e) * gaussian(random) + read * gaussian(random) : e;
      data[(y * width + x) * 3 + c] = encodeSrgb16(Math.max(0, Math.min(1, sample / peak)));
    }
  }
  return { width, height, data };
}

const image = syntheticFrame(width, height);
{ const t0 = Date.now(); const g = (x: number, y: number) => decodeSrgb16(image.data[(y * width + x) * 3 + 1]); estimateNoiseModelFrom(g, () => false, width, height); console.log(`noise model read: ${((Date.now() - t0) / 1000).toFixed(2)} s`); }
const threads = Number(arg('threads') ?? 0), search = arg('search') === 'fast' ? 'fast' as const : 'full' as const, guard = process.argv.includes('--guard');
const pool = threads ? createTilePool(threads) : null;
if (pool) { const tiny = syntheticFrame(64, 64); await ownDenoiseRgb16Parallel(tiny, { strength, search, runner: pool.run, concurrency: threads }); } // warm the threads: starting them is not part of the denoise
const t = Date.now();
let busy = 0; const timed = pool ? async (t: Parameters<typeof pool.run>[0]) => { const a = Date.now(); const o = await pool.run(t); busy += Date.now() - a; return o; } : null;
const r = pool ? await ownDenoiseRgb16Parallel(image, { strength, guard, search, runner: timed!, concurrency: threads }) : ownDenoiseRgb16(image, { strength, guard, search });
await pool?.close(); if (pool) console.log(`sum of tile round trips ${(busy / 1000).toFixed(1)} s`);
console.log(`${width}x${height} (${(width * height / 1e6).toFixed(1)} MP) strength ${strength}: ${((Date.now() - t) / 1000).toFixed(1)} s, ${threads ? threads + ' threads, ' : 'single thread, '}rss ${Math.round(process.resourceUsage().maxRSS / 1024)} MB, effective ${r.strength}`);
const save = arg('save'); if (save) writeFileSync(save, Buffer.from(r.data.buffer, r.data.byteOffset, r.data.byteLength));
if (process.argv.includes('--truth')) {
  const clean = syntheticFrame(width, height, false); let se = 0, se0 = 0;
  for (let i = 0; i < clean.data.length; i++) { const d = (clean.data[i] - r.data[i]) / 257, d0 = (clean.data[i] - image.data[i]) / 257; se += d * d; se0 += d0 * d0; }
  console.log(`RMS error vs the noise-free scene (8-bit codes): ${Math.sqrt(se / clean.data.length).toFixed(3)} (noisy input ${Math.sqrt(se0 / clean.data.length).toFixed(3)})`);
}
const cmp = arg('compare');
if (cmp) {
  const b = readFileSync(cmp), ref = new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  let max = 0, sum = 0, changed = 0;
  for (let i = 0; i < ref.length; i++) { const d = Math.abs(ref[i] - r.data[i]); if (d > max) max = d; sum += d; if (d) changed++; }
  console.log(`vs reference: max ${max}, mean ${(sum / ref.length).toFixed(2)}, changed ${(100 * changed / ref.length).toFixed(2)}%`);
}
