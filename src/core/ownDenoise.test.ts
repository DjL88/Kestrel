import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addSensorNoise, gaussian, makeChart, rng, noiseFreeReference, peakElectrons, readNoiseElectrons, toDisplayFloat, toRgba8, type LinearImage } from './denoiseEvalScene';
import { evaluateDenoise } from './denoiseEvalMetrics';
import { denoiseBudget, denoiseLinear, protectDetail, quietestReadsLow, encode8, estimateNoiseModel, noiseModelFromIso, planeSigmasOf, SRGB_TO_LINEAR } from './ownDenoise';
import { detailKeptLinear, detailKeptStabilised, LOCAL_GUARD_TARGET, guardedOwnDenoise, ownDenoise, ownDenoiseRgb16, ownDenoiseRgb16Parallel, runTileTask, type TileTask } from './ownDenoiseImage';

const chart = makeChart(128);
const noisyAt = (iso: number, bayer = false, size = 128) => toRgba8(addSensorNoise(size === 128 ? chart.image : makeChart(size).image, { iso, seed: 4, bayer }));

test('blind noise reading lands near the true shot + read noise model on a synthetic chart', () => {
  const big = makeChart(192).image;
  for (const iso of [3200, 12800]) {
    const model = estimateNoiseModel(toRgba8(addSensorNoise(big, { iso, seed: 1 })), 192, 192)!;
    assert.ok(model, 'a reading is made');
    const peak = peakElectrons(iso), read = readNoiseElectrons(iso);
    // Variance at mid grey, where both terms matter: within 40 % of the truth.
    const at = (m: { a: number; b: number }) => m.a * 0.3 + m.b, truth = 0.3 / peak + (read / peak) ** 2;
    assert.ok(Math.abs(at(model) - truth) / truth < 0.4, `ISO ${iso}: ${at(model)} vs ${truth}`);
  }
  assert.equal(estimateNoiseModel(new Uint8ClampedArray(32 * 32 * 4).fill(255), 32, 32), null, 'a blank frame gives no reading');
});

test('ISO prior grows with ISO and the budget grows with ISO and exposure lift, within bounds', () => {
  assert.ok(noiseModelFromIso(6400).a > noiseModelFromIso(400).a);
  assert.equal(denoiseBudget(400, 0), 1);
  assert.ok(denoiseBudget(12800, 0) > denoiseBudget(1600, 0));
  assert.ok(denoiseBudget(1600, 2) > denoiseBudget(1600, 0));
  assert.equal(denoiseBudget(1e6, 9), 2);
});

test('strength 0 returns the input unchanged and the input is never modified', () => {
  const noisy = noisyAt(6400), copy = new Uint8ClampedArray(noisy);
  const same = ownDenoise(noisy, 128, 128, { strength: 0 });
  assert.deepEqual(same.pixels, noisy);
  ownDenoise(noisy, 128, 128, { strength: 0.5 });
  assert.deepEqual(noisy, copy);
  assert.throws(() => ownDenoise(noisy, 128, 128, { strength: 2 }), RangeError);
  assert.throws(() => ownDenoise(noisy.slice(4), 128, 128, { strength: 0.5 }), RangeError);
});

test('it is deterministic and keeps alpha', () => {
  const noisy = noisyAt(6400); noisy[7] = 120;
  const a = ownDenoise(noisy, 128, 128, { strength: 0.4 }), b = ownDenoise(noisy, 128, 128, { strength: 0.4 });
  assert.deepEqual(a.pixels, b.pixels);
  assert.equal(a.pixels[7], 120);
});

test('on the synthetic chart it removes most flat-area noise, keeps fine contrast and does not ring', () => {
  for (const bayer of [false, true]) {
    const noisy = noisyAt(12800, bayer);
    const reference = toDisplayFloat(noiseFreeReference(chart.image, bayer));
    const before = evaluateDenoise(noisy, noisy, reference, 128, 128, chart.masks);
    const out = ownDenoise(noisy, 128, 128, { strength: 0.4 }).pixels;
    const after = evaluateDenoise(noisy, out, reference, 128, 128, chart.masks);
    assert.ok(after.psnr > before.psnr + 2.5, `PSNR ${before.psnr} -> ${after.psnr} (bayer ${bayer})`);
    assert.ok(after.flatResidual < 0.6, 'flat noise is mostly gone');
    assert.ok(after.detailVsClean > 0.9, 'fine contrast against the clean reference is kept');
    assert.ok(Math.abs(after.halo) < 0.03, 'no ringing or smearing around the hard edge');
    assert.ok(after.addedTexture < 0, 'no texture is added in flat areas');
  }
});

test('noise is handled by brightness: the shadows are denoised as well as the sky', () => {
  const noisy = noisyAt(12800), reference = toDisplayFloat(chart.image);
  const out = ownDenoise(noisy, 128, 128, { strength: 0.4 }).pixels;
  const rms = (pixels: Uint8ClampedArray, mask: Uint8Array) => {
    let s = 0, n = 0;
    for (let p = 0; p < mask.length; p++) if (mask[p]) { s += (pixels[p * 4 + 1] - reference[p * 3 + 1]) ** 2; n++; }
    return Math.sqrt(s / n);
  };
  assert.ok(rms(out, chart.masks.flatDark) < rms(noisy, chart.masks.flatDark) * 0.6);
  assert.ok(rms(out, chart.masks.flatBright) < rms(noisy, chart.masks.flatBright) * 0.6);
});

test('a clean image is left essentially alone', () => {
  const clean: LinearImage = chart.image, px = toRgba8(clean);
  const result = ownDenoise(px, 128, 128, { strength: 0.5, iso: 100 });
  let worst = 0, sum = 0;
  for (let i = 0; i < px.length; i++) if (i % 4 !== 3) { const d = Math.abs(px[i] - result.pixels[i]); worst = Math.max(worst, d); sum += d; }
  assert.ok(sum / (px.length * 0.75) < 1.2, 'mean change under about one level');
  assert.ok(worst < 40);
});

test('tonal zones add strength where asked and nothing elsewhere', () => {
  const noisy = noisyAt(12800), reference = toDisplayFloat(chart.image);
  const base = ownDenoise(noisy, 128, 128, { strength: 0.1 }).pixels;
  const zoned = ownDenoise(noisy, 128, 128, { strength: 0.1, zones: { blacks: 2, shadows: 2 } }).pixels;
  const rms = (pixels: Uint8ClampedArray, mask: Uint8Array) => { let s = 0, n = 0; for (let p = 0; p < mask.length; p++) if (mask[p]) { s += (pixels[p * 4 + 1] - reference[p * 3 + 1]) ** 2; n++; } return Math.sqrt(s / n); };
  assert.ok(rms(zoned, chart.masks.flatDark) < rms(base, chart.masks.flatDark), 'shadows cleaner with the shadow zones up');
  assert.ok(Math.abs(rms(zoned, chart.masks.flatBright) - rms(base, chart.masks.flatBright)) < 0.6, 'sky unchanged');
});

test('no reading and no ISO means nothing is changed, with a plain reason', () => {
  const flat = new Uint8ClampedArray(64 * 64 * 4).fill(200);
  const result = ownDenoise(flat, 64, 64, { strength: 0.5 });
  assert.deepEqual(result.pixels, flat);
  assert.match(result.note ?? '', /could not be read/);
});

test('the quality guard measures detail on a common noise scale and backs strength off or refuses', () => {
  const noisy = noisyAt(12800);
  const model = estimateNoiseModel(noisy, 128, 128)!;
  const light = ownDenoise(noisy, 128, 128, { strength: 0.05 }), heavy = ownDenoise(noisy, 128, 128, { strength: 1 });
  const dl = detailKeptStabilised(noisy, light.pixels, 128, 128, model), dh = detailKeptStabilised(noisy, heavy.pixels, 128, 128, model);
  assert.ok(dl.ratio > dh.ratio, 'more strength keeps less detail');
  const guarded = guardedOwnDenoise(noisy, 128, 128, { strength: 1 });
  assert.ok(guarded.strength >= 0 && guarded.strength <= 1);
  assert.ok(detailKeptStabilised(noisy, guarded.pixels, 128, 128, model).ratio > dh.ratio, 'the guard keeps more detail than the open run');
  // Strong real structure under a tiny noise model is kept at full strength: the guard does not back off for nothing.
  const fine = new Uint8ClampedArray(128 * 128 * 4);
  for (let p = 0; p < 128 * 128; p++) { const v = ((p % 128) + Math.floor(p / 128)) % 2 ? 200 : 40; fine.set([v, v, v, 255], p * 4); }
  assert.equal(guardedOwnDenoise(fine, 128, 128, { strength: 1, model: { a: 1e-6, b: 1e-8 } }).guarded, false);
});

test('large sizes stay valid and tiny ones are refused', () => {
  assert.throws(() => ownDenoise(new Uint8ClampedArray(8 * 8 * 4), 8, 8, { strength: 0.5 }), RangeError);
});

test('a tiled run equals the whole-picture engine and leaves no seam; RGB16 matches the 8-bit preview', () => {
  const size = 832, big = makeChart(832), noisy = toRgba8(addSensorNoise(big.image, { iso: 6400, seed: 2 }));
  const options = { strength: 0.4 };
  const tiled = ownDenoise(noisy, size, size, options);
  assert.ok(tiled.model);
  // Whole-picture engine at the same model and the same noise reading.
  const lin = new Float32Array(size * size * 3);
  for (let p = 0; p < size * size; p++) for (let c = 0; c < 3; c++) lin[p * 3 + c] = SRGB_TO_LINEAR[noisy[p * 4 + c]];
  const whole = denoiseLinear(lin, size, size, tiled.model!, options, planeSigmasOf(lin, size, size, tiled.model!));
  let sum = 0, seam = 0, seamN = 0, other = 0, otherN = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let c = 0; c < 3; c++) {
    const d = Math.abs(tiled.pixels[(y * size + x) * 4 + c] - encode8(whole[(y * size + x) * 3 + c]));
    sum += d;
    if (x === 767 || x === 768) { seam += d; seamN++; } else { other += d; otherN++; }
  }
  assert.ok(sum / (size * size * 3) < 0.6, `mean difference ${sum / (size * size * 3)} levels`);
  assert.ok(seam / seamN < other / otherN * 1.6 + 0.1, 'no extra difference along the tile seam');
  // 16-bit master: the same picture widened to 16 bits comes back within a level of the 8-bit preview.
  const data = new Uint16Array(size * size * 3);
  for (let p = 0; p < size * size; p++) for (let c = 0; c < 3; c++) data[p * 3 + c] = noisy[p * 4 + c] * 257;
  const before16 = new Uint16Array(data);
  const master = ownDenoiseRgb16({ width: size, height: size, data }, { ...options, model: tiled.model! });
  let diff = 0;
  for (let p = 0; p < size * size; p++) for (let c = 0; c < 3; c++) diff += Math.abs(master.data[p * 3 + c] / 257 - tiled.pixels[p * 4 + c]);
  assert.ok(diff / (size * size * 3) < 0.35, `16-bit differs from 8-bit by ${diff / (size * size * 3)} levels`);
  assert.deepEqual(data, before16, 'the master passed in is untouched');
});

test('RGB16 strength 0 and unreadable noise return the master unchanged', () => {
  const data = new Uint16Array(64 * 64 * 3).fill(40000);
  assert.deepEqual(ownDenoiseRgb16({ width: 64, height: 64, data }, { strength: 0 }).data, data);
  const r = ownDenoiseRgb16({ width: 64, height: 64, data }, { strength: 0.5 });
  assert.deepEqual(r.data, data);
  assert.match(r.note ?? '', /could not be read/);
});

test('thread-pool path gives the same 16-bit result as the in-line path, whatever the order tiles finish in', async () => {
  const size = 1200; // more than one 512 px tile each way, so seams and halos are exercised
  const chart2 = makeChart(256).image, big: LinearImage = { width: size, height: 700, data: new Float32Array(size * 700 * 3) };
  for (let y = 0; y < big.height; y++) for (let x = 0; x < big.width; x++) for (let c = 0; c < 3; c++) big.data[(y * size + x) * 3 + c] = chart2.data[((y % 256) * 256 + (x % 256)) * 3 + c];
  const rgba = toRgba8(addSensorNoise(big, { iso: 6400, seed: 3 })), data = new Uint16Array(size * 700 * 3);
  for (let p = 0; p < size * 700; p++) for (let c = 0; c < 3; c++) data[p * 3 + c] = rgba[p * 4 + c] * 257;
  const image = { width: size, height: 700, data };
  const inline = ownDenoiseRgb16(image, { strength: 0.5 }).data;
  // A runner that finishes tiles in reverse-ish order, like threads would.
  const runner = (task: TileTask) => new Promise<Uint16Array>(resolve => setTimeout(() => resolve(runTileTask(task)), Math.floor(Math.random() * 5)));
  const pooled = await ownDenoiseRgb16Parallel(image, { strength: 0.5, runner, concurrency: 5 });
  assert.deepEqual(pooled.data, inline);
  assert.equal(pooled.strength, 0.5);
});

test("'fast' search is a cheaper approximation: still removes most noise, never exceeds the full search's change by much", () => {
  const noisy = noisyAt(6400, false, 192);
  const full = ownDenoise(noisy, 192, 192, { strength: 0.5 }).pixels, fast = ownDenoise(noisy, 192, 192, { strength: 0.5, search: 'fast' }).pixels;
  let diff = 0; for (let p = 0; p < full.length; p++) diff += Math.abs(full[p] - fast[p]);
  assert.ok(diff / full.length < 3, `mean code difference ${diff / full.length}`);
  const dense = ownDenoise(noisy, 192, 192, { strength: 0.5, search: 'dense' }).pixels;
  let dd = 0; for (let p = 0; p < full.length; p++) dd += Math.abs(full[p] - dense[p]);
  assert.ok(dd / full.length < 1.5, `dense and default searches agree closely (${dd / full.length})`);
});

test('the blind noise reading no longer reads low: the quietest-blocks bias is corrected', () => {
  // The constant: quietest fifth of pure-noise 8 x 8 blocks reads about 0.67 of the true variance.
  const random = rng(5), med = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; }, vars: number[] = [];
  for (let n = 0; n < 6000; n++) {
    const t = Array.from({ length: 64 }, () => gaussian(random)), d: number[] = [];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { if (x + 3 < 8) d.push(t[y * 8 + x] - t[y * 8 + x + 3]); if (y + 3 < 8) d.push(t[y * 8 + x] - t[(y + 3) * 8 + x]); }
    const c = med(d), mad = med(d.map(v => Math.abs(v - c)));
    vars.push((1.4826 * mad / Math.SQRT2) ** 2);
  }
  vars.sort((a, b) => a - b);
  assert.ok(Math.abs(med(vars.slice(0, Math.floor(vars.length * 0.2))) - quietestReadsLow(0.2)) < 0.04, 'table matches a fresh simulation');
  // On a synthetic chart with independent noise the fitted sd lands within 15 % of the truth at high ISO (it was 16 to 29 % low).
  const big = makeChart(512).image;
  for (const iso of [6400, 12800, 25600]) {
    const m = estimateNoiseModel(toRgba8(addSensorNoise(big, { iso, seed: 8 })), 512, 512)!, peak = peakElectrons(iso), read = readNoiseElectrons(iso);
    const ratio = Math.sqrt((m.a * 0.3 + m.b) / (0.3 / peak + (read / peak) ** 2));
    assert.ok(ratio > 0.85 && ratio < 1.15, `ISO ${iso}: sd ratio ${ratio}`);
  }
});

test('the local guard protects detailed blocks and still cleans smooth ones, and tiling does not change it', () => {
  const size = 832, noisy = toRgba8(addSensorNoise(makeChart(size).image, { iso: 25600, seed: 5 }));
  const model = estimateNoiseModel(noisy, size, size)!;
  const open = ownDenoise(noisy, size, size, { strength: 1 }), guarded = ownDenoise(noisy, size, size, { strength: 1, guard: true });
  const g = (px: Uint8ClampedArray) => { const o = new Float32Array(size * size); for (let p = 0; p < o.length; p++) o[p] = SRGB_TO_LINEAR[px[p * 4 + 1]]; return o; };
  const before = g(noisy), dOpen = detailKeptLinear(before, g(open.pixels), size, size, model), dGuard = detailKeptLinear(before, g(guarded.pixels), size, size, model);
  assert.ok(dGuard.ratio > dOpen.ratio, `guarded keeps more detail (${dGuard.ratio} vs ${dOpen.ratio})`);
  assert.ok(guarded.strength > 0, 'the whole picture is not refused: local weights do the work');
  // Smooth areas are cleaned about as much as without the guard: noise (robust, lag 3) in the flattest quarter of 32 px blocks.
  const quiet = (px: Uint8ClampedArray) => { const a = g(px), reads: number[] = []; for (let by = 0; by + 32 <= size; by += 32) for (let bx = 0; bx + 32 <= size; bx += 32) { let s = 0, s2 = 0, n = 0; for (let y = by; y < by + 32; y++) for (let x = bx; x + 3 < bx + 32; x++) { const d = a[y * size + x] - a[y * size + x + 3]; s += d; s2 += d * d; n++; } reads.push(Math.sqrt(s2 / n - (s / n) ** 2)); } reads.sort((p, q) => p - q); return reads[Math.floor(reads.length / 8)]; };
  assert.ok(quiet(guarded.pixels) < quiet(noisy) * 0.6, 'smooth blocks are still cleaned');
  // Tiling: the same guard on one big tile (whole-picture engine) matches the tiled run.
  const lin = new Float32Array(size * size * 3);
  for (let p = 0; p < size * size; p++) for (let c = 0; c < 3; c++) lin[p * 3 + c] = SRGB_TO_LINEAR[noisy[p * 4 + c]];
  const whole = denoiseLinear(lin, size, size, guarded.model!, { strength: 1, localGuard: { target: LOCAL_GUARD_TARGET } }, planeSigmasOf(lin, size, size, guarded.model!));
  let diff = 0;
  for (let p = 0; p < size * size; p++) for (let c = 0; c < 3; c++) diff += Math.abs(guarded.pixels[p * 4 + c] - encode8(whole[p * 3 + c]));
  assert.ok(diff / (size * size * 3) < 0.6, `tiled guard differs from whole-picture guard by ${diff / (size * size * 3)} levels`);
});

test('protectDetail hands back just enough of the original where structure was lost, and leaves flat blocks alone', () => {
  const w = 64, h = 32, Y = new Float32Array(w * h), Yd = new Float32Array(w * h);
  // Left half: fine stripes 8 sd tall that denoising halved; right half: flat (noise-only differences, below the 4.5 sd floor).
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = y * w + x, stripe = x < 32 ? (x % 2 ? 8 : 0) : 0.3 * ((x * 7 + y * 3) % 5 - 2); Y[p] = stripe; Yd[p] = x < 32 ? stripe / 2 : 0; }
  const out = Float32Array.from(Yd);
  protectDetail(Y, out, [[Y, out]], w, h, 1, 0.93);
  const kept = (a: Float32Array) => { let o = 0, k = 0; for (let y = 0; y < h; y++) for (let x = 2; x < 28; x++) { const st = Math.abs(Y[y * w + x] - Y[y * w + x + 1]); o += st; k += Math.min(st, Math.abs(a[y * w + x] - a[y * w + x + 1])); } return k / o; };
  assert.ok(kept(Yd) < 0.55 && kept(out) > 0.88, `kept ${kept(Yd)} -> ${kept(out)}`);
  for (let y = 0; y < h; y++) for (let x = 40; x < 56; x++) assert.equal(out[y * w + x], Yd[y * w + x], 'the flat half keeps the full denoise');
});
