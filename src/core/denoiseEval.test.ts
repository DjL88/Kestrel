import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addSensorNoise, makeChart, noiseFreeReference, peakElectrons, rng, toDisplayFloat, toRgba8 } from './denoiseEvalScene';
import { BASELINE_DENOISERS, formatEvalTable, runDenoiseEval } from './denoiseEval';
import { evaluateDenoise } from './denoiseEvalMetrics';

test('chart is deterministic and its masks do not overlap wrongly', () => {
  const a = makeChart(128), b = makeChart(128);
  assert.deepEqual(a.image.data, b.image.data);
  for (let p = 0; p < 128 * 128; p++) assert.ok(a.masks.flat[p] + a.masks.detail[p] <= 1);
  assert.ok(a.masks.detail.some(v => v) && a.masks.flatBright.some(v => v) && a.masks.edgeBright.some(v => v));
  assert.throws(() => makeChart(100));
});

test('sensor noise: shot noise grows with signal, falls with light, and the mean stays unbiased', () => {
  const flat = (v: number) => ({ width: 64, height: 64, data: new Float32Array(64 * 64 * 3).fill(v) });
  const stats = (v: number, iso: number) => {
    const n = addSensorNoise(flat(v), { iso, seed: 3 }).data;
    const mean = n.reduce((s, x) => s + x, 0) / n.length;
    return { mean, sd: Math.sqrt(n.reduce((s, x) => s + (x - mean) ** 2, 0) / n.length) };
  };
  const dim = stats(0.1, 3200), bright = stats(0.6, 3200), lowIso = stats(0.6, 200);
  assert.ok(Math.abs(bright.mean - 0.6) < 0.01 && Math.abs(dim.mean - 0.1) < 0.01);
  assert.ok(bright.sd > dim.sd, 'absolute noise grows with signal');
  assert.ok(bright.sd / bright.mean < dim.sd / dim.mean, 'relative noise is worse in the dark');
  assert.ok(lowIso.sd < bright.sd / 3, 'a lower ISO is much cleaner');
  assert.ok(peakElectrons(6400) < peakElectrons(100));
  // Theory: sd of the normalised value is sqrt(v / peak + (read / peak)^2).
  const peak = peakElectrons(3200);
  assert.ok(Math.abs(bright.sd - Math.sqrt(0.6 / peak + (3 * 1.6 / peak) ** 2)) / bright.sd < 0.1);
  assert.equal(rng(5)(), rng(5)());
});

test('the metrics tell a perfect output, the noisy input and a blur apart', () => {
  const chart = makeChart(128), size = 128;
  const noisy = toRgba8(addSensorNoise(chart.image, { iso: 12800, seed: 2 }));
  const clean = toDisplayFloat(chart.image), cleanRgba = toRgba8(chart.image);
  const perfect = evaluateDenoise(noisy, cleanRgba, clean, size, size, chart.masks);
  const raw = evaluateDenoise(noisy, noisy, clean, size, size, chart.masks);
  assert.ok(perfect.psnr > raw.psnr + 10 && perfect.ssim > raw.ssim);
  assert.ok(perfect.flatResidual < 0.05 && Math.abs(raw.flatResidual - 1) < 1e-6);
  assert.ok(Math.abs(perfect.detailVsClean - 1) < 0.05 && Math.abs(perfect.halo) < 0.02);
  // A heavy blur removes noise but destroys fine structure: the detail numbers must say so.
  const blurred = new Uint8ClampedArray(noisy);
  for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) for (let c = 0; c < 3; c++) {
    let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += noisy[((y + dy) * size + x + dx) * 4 + c];
    blurred[(y * size + x) * 4 + c] = s / 9;
  }
  const blur = evaluateDenoise(noisy, blurred, clean, size, size, chart.masks);
  assert.ok(blur.detailVsClean < 0.75 && blur.detailKept < raw.detailKept);
  assert.ok(blur.halo < perfect.halo, 'smearing reads as a negative halo');
});

test('Bayer sampling and demosaic agree on the RGGB layout: a flat grey scene comes back flat grey', () => {
  const grey = { width: 64, height: 64, data: new Float32Array(64 * 64 * 3).fill(0.3) };
  const ref = noiseFreeReference(grey, true);
  assert.ok(ref.data.every(v => Math.abs(v - 0.3) < 1e-6));
  const tint = { width: 64, height: 64, data: Float32Array.from({ length: 64 * 64 * 3 }, (_, i) => [0.5, 0.3, 0.1][i % 3]) };
  const back = noiseFreeReference(tint, true);
  for (let y = 2; y < 62; y++) for (let x = 2; x < 62; x++) for (let c = 0; c < 3; c++) assert.ok(Math.abs(back.data[(y * 64 + x) * 3 + c] - tint.data[(y * 64 + x) * 3 + c]) < 1e-5, 'a flat colour survives the mosaic');
});

test('Bayer reference is the same scene through the same mosaic', () => {
  const chart = makeChart(128);
  assert.equal(noiseFreeReference(chart.image, false), chart.image);
  const ref = noiseFreeReference(chart.image, true);
  assert.equal(ref.data.length, chart.image.data.length);
  assert.notDeepEqual(ref.data, chart.image.data);
});

test('the runner is deterministic and the baseline table is complete', () => {
  const options = { scenarios: [{ iso: 3200, liftEv: 0 }, { iso: 3200, liftEv: 2 }], bayer: [false], size: 128 } as const;
  const a = runDenoiseEval(options), b = runDenoiseEval(options);
  assert.deepEqual(a, b);
  assert.equal(a.length, BASELINE_DENOISERS.length * 2);
  const noise = (lift: number) => a.find(r => r.denoiser === 'none' && r.liftEv === lift)!.metrics.psnr;
  assert.ok(noise(2) < noise(0) - 3, 'a frame exposed 2 stops dark and lifted is much noisier');
  const table = formatEvalTable(a);
  assert.match(table, /Current: colour 0.8/);
  const none = a.find(r => r.denoiser === 'none' && !r.liftEv)!, current = a.find(r => r.denoiser === 'current-default' && !r.liftEv)!;
  assert.ok(current.metrics.psnr >= none.metrics.psnr - 0.5, 'the shipped denoise should not make PSNR much worse');
  for (const row of a) for (const v of Object.values(row.metrics)) assert.ok(Number.isFinite(v));
});
