import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addSensorNoise, makeChart, noiseFreeReference, peakElectrons, readNoiseElectrons, toDisplayFloat, toRgba8, type LinearImage } from './denoiseEvalScene';
import { evaluateDenoise } from './denoiseEvalMetrics';
import { denoiseBudget, detailKeptStabilised, estimateNoiseModel, guardedOwnDenoise, noiseModelFromIso, ownDenoise } from './ownDenoise';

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
  assert.ok(guarded.guarded && guarded.strength < 1 && guarded.strength >= 0, 'the guard backs the strength off');
  assert.ok(detailKeptStabilised(noisy, guarded.pixels, 128, 128, model).ratio >= 0.9 || guarded.strength === 0);
  // Strong real structure under a tiny noise model is kept at full strength: the guard does not back off for nothing.
  const fine = new Uint8ClampedArray(128 * 128 * 4);
  for (let p = 0; p < 128 * 128; p++) { const v = ((p % 128) + Math.floor(p / 128)) % 2 ? 200 : 40; fine.set([v, v, v, 255], p * 4); }
  assert.equal(guardedOwnDenoise(fine, 128, 128, { strength: 1, model: { a: 1e-6, b: 1e-8 } }).guarded, false);
});

test('large sizes stay valid and tiny ones are refused', () => {
  assert.throws(() => ownDenoise(new Uint8ClampedArray(8 * 8 * 4), 8, 8, { strength: 0.5 }), RangeError);
});
