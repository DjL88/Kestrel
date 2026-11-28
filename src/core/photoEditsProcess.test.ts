import assert from 'node:assert/strict';
import test from 'node:test';
import { isNeutralWhiteBalance, whiteBalanceGains } from './asShotWhite';
import { calibrationMatrix, isNeutralCalibration, type Calibration } from './calibration';
import { channelCurveLuts, gradeParams, gradePixel, isNeutralGrade, type ColourGrade } from './colourGrade';
import { applyCurveLut, curveLut, isNeutralCurve, isNeutralMixer, mixerParams, mixPixel, type ColourMixer, type CurvePoint } from './curveMixer';
import { master16Blocker } from './master16';
import {
  applyPhotoEdit, applyPhotoEditLinear, contrastCurve, contrastSharpness, editParams as liveParams, isEmptyEdit, isNeutralEdit,
  SHOULDER_KNEE, shoulderBend, type PhotoEdit,
} from './photoEdits';

/*
 * FROZEN: the first tone process exactly as it was on main on 28 Nov 2026, before process 2 existed. It is kept here,
 * word for word, so that a recipe without `process` is proven to draw the same bytes for ever. Do not "tidy" it.
 */
/* eslint-disable */
const First = (() => {
const linear = Array.from({ length: 256 }, (_, index) => {
    const encoded = index / 255;
    return encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;
  });
  
  // Perceptual brightness uses finer tonal tables than the 8-bit image itself,
  // avoiding unnecessary extra steps in smooth skies and backgrounds.
  const MIDTONE_TABLE_SIZE = 16384;
  const encodeLuma = Float32Array.from({ length: MIDTONE_TABLE_SIZE + 1 }, (_, i) => {
    const value = i / MIDTONE_TABLE_SIZE;
    return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
  });
  const decodeLuma = Float32Array.from({ length: MIDTONE_TABLE_SIZE + 1 }, (_, i) => {
    const value = i / MIDTONE_TABLE_SIZE;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const fromLinearLuma = (value: number) => encodeLuma[Math.min(MIDTONE_TABLE_SIZE, Math.max(0, Math.round(value * MIDTONE_TABLE_SIZE)))];
  const toLinearLuma = (value: number) => decodeLuma[Math.min(MIDTONE_TABLE_SIZE, Math.max(0, Math.round(value * MIDTONE_TABLE_SIZE)))];
  const smoothstep = (low: number, high: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - low) / (high - low)));
    return t * t * (3 - 2 * t);
  };
  
  function editParams(edit: PhotoEdit) {
    const gain = 2 ** (edit.exposure * 0.4);
    const warmth = edit.warmth * 0.08;
    const tint = (edit.tint ?? 0) * 0.12;
    const wb = isNeutralWhiteBalance(edit.whiteBalance) ? [1, 1, 1] : whiteBalanceGains(edit.whiteBalance!.asShotK, edit.whiteBalance!.kelvin);
    return {
      // On a neutral pixel, balance the magenta gains against green's linear luma weight.
      channelGain: [gain * wb[0] * (1 + warmth) * (1 + tint), gain * wb[1] * (1 - tint * (0.2848 / 0.7152)), gain * wb[2] * (1 - warmth) * (1 + tint)] as const,
      // A bounded monotonic midtone curve: pure black and white stay in place,
      // unlike exposure which multiplies scene-linear light in EV stops.
      brightness: (edit.brightness ?? 0) * 0.11,
      // Colour -2 is fully monochrome. Other slider positions keep their existing scale.
      colour: edit.colour === -2 ? -1 : edit.colour * 0.2,
      contrast: 1 + (edit.contrast ?? 0) * 0.35,
      highlights: (edit.highlights ?? 0) * 0.3,
      shadows: (edit.shadows ?? 0) * 0.3,
      blackPoint: -(edit.blacks ?? 0) * 0.02,
      whitePoint: 1 - (edit.whites ?? 0) * 0.08,
      vibrance: (edit.vibrance ?? 0) * 0.3,
      // Only a valid, non-neutral curve or mixer is used; a malformed saved value is ignored rather than guessed at.
      curve: !isNeutralCurve(edit.curve) ? curveLut(edit.curve as CurvePoint[]) : null,
      mixer: !isNeutralMixer(edit.mixer) ? mixerParams(edit.mixer as ColourMixer) : null,
      calibration: !isNeutralCalibration(edit.calibration) ? calibrationMatrix(edit.calibration as Calibration) : null,
      grade: !isNeutralGrade(edit.grade) ? gradeParams(edit.grade as ColourGrade) : null,
      // When any channel curve is set, these tables (master curve then channel curve) replace `curve`.
      channelLuts: channelCurveLuts(edit.curve, edit.channelCurves),
    };
  }
  type EditParams = ReturnType<typeof editParams>;
  // Display encoding for any precision: a fine table read with linear interpolation, so 16-bit output has no steps.
  const ENCODE_STEPS = 65536;
  const encodeFine = Float32Array.from({ length: ENCODE_STEPS + 1 }, (_, i) => {
    const value = i / ENCODE_STEPS;
    return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
  });
  /** Linear light (0 to 1, clipped) to display-encoded sRGB (0 to 1). */
  function encodeLinear(value: number): number {
    if (!(value > 0)) return 0;
    if (value >= 1) return 1;
    const at = value * ENCODE_STEPS;
    const low = Math.floor(at);
    return encodeFine[low] + (encodeFine[low + 1] - encodeFine[low]) * (at - low);
  }
  function tonePixel(red: number, green: number, blue: number, p: EditParams, out: Float32Array): void {
    const { channelGain, brightness, colour, contrast, highlights, shadows, blackPoint, whitePoint, vibrance, curve, mixer, grade, channelLuts, calibration: m } = p;
    red *= channelGain[0];
    green *= channelGain[1];
    blue *= channelGain[2];
    if (m) {
      const r = red, g = green, b = blue;
      red = Math.max(0, m[0] * r + m[1] * g + m[2] * b);
      green = Math.max(0, m[3] * r + m[4] * g + m[5] * b);
      blue = Math.max(0, m[6] * r + m[7] * g + m[8] * b);
    }
    if (highlights !== 0 || shadows !== 0 || blackPoint !== 0 || whitePoint !== 1) {
      const range = whitePoint - blackPoint;
      red = (red - blackPoint) / range;
      green = (green - blackPoint) / range;
      blue = (blue - blackPoint) / range;
      const perceived = encodeLinear(0.2126 * red + 0.7152 * green + 0.0722 * blue);
      const factor = Math.max(0, 1 + shadows * (1 - smoothstep(0, 0.6, perceived)) + highlights * smoothstep(0.4, 1, perceived));
      red *= factor;
      green *= factor;
      blue *= factor;
    }
    let luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    if (brightness !== 0 && luminance > 0 && luminance < 1) {
      const e = fromLinearLuma(luminance);
      const lifted = e + 4 * brightness * e * (1 - e);
      // With brightness in [-0.22, 0.22] the curve remains monotonic.
      // Preserve existing chromaticity and do not invent highlights.
      const requestedFactor = toLinearLuma(lifted) / luminance;
      // Avoid blowing out one saturated channel just to increase overall luma.
      // Keep a little encoded highlight headroom where it still exists.
      const peak = Math.max(red, green, blue);
      const factor = requestedFactor > 1 && peak > 0 ? Math.min(requestedFactor, Math.max(1, 0.992 / peak)) : requestedFactor;
      red *= factor;
      green *= factor;
      blue *= factor;
      luminance *= factor;
    }
    const monochrome = colour === -1;
    let saturation = monochrome ? 0 : 1 + colour;
    if (!monochrome && vibrance !== 0) {
      const high = Math.max(red, green, blue);
      const chroma = high > 0 ? (high - Math.min(red, green, blue)) / high : 0;
      saturation += vibrance * (1 - Math.min(1, chroma));
    }
    red = luminance + (red - luminance) * saturation;
    green = luminance + (green - luminance) * saturation;
    blue = luminance + (blue - luminance) * saturation;
    if (mixer) {
      mixPixel(red, green, blue, mixer, out, encodeLinear);
      red = out[0];
      green = out[1];
      blue = out[2];
    }
    out[0] = encodeLinear(red);
    out[1] = encodeLinear(green);
    out[2] = encodeLinear(blue);
    if (contrast !== 1) {
      for (let c = 0; c < 3; c += 1) out[c] = Math.min(1, Math.max(0, 0.5 + (out[c] - 0.5) * contrast));
    }
    if (grade) gradePixel(out, grade);
    if (channelLuts) {
      for (let c = 0; c < 3; c += 1) out[c] = applyCurveLut(out[c], channelLuts[c]);
    } else if (curve) {
      for (let c = 0; c < 3; c += 1) out[c] = applyCurveLut(out[c], curve);
    }
  }
  
  
  function apply(pixels: Uint8ClampedArray, edit: PhotoEdit): void {
    const params = editParams(edit);
    const out = new Float32Array(3);
    for (let index = 0; index < pixels.length; index += 4) {
      tonePixel(linear[pixels[index]], linear[pixels[index + 1]], linear[pixels[index + 2]], params, out);
      pixels[index] = Math.round(out[0] * 255);
      pixels[index + 1] = Math.round(out[1] * 255);
      pixels[index + 2] = Math.round(out[2] * 255);
    }
  }
  return { apply };
})();
/* eslint-enable */

/** A fixed, repeatable stream of numbers from 0 to 1. */
function stream(seed: number): () => number {
  let state = seed >>> 0;
  return () => ((state = (state * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function randomPixels(count: number, next: () => number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i += 1) {
    // A mix of free colours, near-greys, near-blacks and near-whites, where clipping and hue maths are most delicate.
    const kind = next();
    const base = kind < 0.25 ? next() * 0.08 : kind < 0.5 ? 0.9 + next() * 0.1 : next();
    for (let c = 0; c < 3; c += 1) pixels[i * 4 + c] = Math.round(255 * Math.min(1, Math.max(0, kind < 0.75 ? base + (next() - 0.5) * 0.1 : next())));
    pixels[i * 4 + 3] = 255;
  }
  return pixels;
}

function randomEdit(next: () => number): PhotoEdit {
  const pick = (range: number) => (next() < 0.45 ? 0 : Math.round((next() * 2 - 1) * range * 100) / 100);
  const edit: PhotoEdit = { exposure: pick(5), warmth: pick(2), colour: next() < 0.1 ? -2 : pick(2) };
  for (const key of ['tint', 'brightness', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'vibrance'] as const) {
    const value = pick(2);
    if (value !== 0) edit[key] = value;
  }
  if (next() < 0.2) edit.curve = [[0, 0], [0.3, 0.22 + next() * 0.1], [0.7, 0.7 + next() * 0.1], [1, 1]] as CurvePoint[];
  if (next() < 0.15) edit.grade = { shadows: [220, 0.2], midtones: [40, 0.1], highlights: [50, 0.15], balance: 0.1 } as ColourGrade;
  if (next() < 0.15) edit.calibration = { red: [0.1, 0.2], green: [-0.1, 0.1], blue: [0.05, -0.2] } as Calibration;
  if (next() < 0.15) edit.mixer = { hue: [0.2, 0, 0, 0, 0, -0.3, 0, 0], saturation: [0.3, 0, 0.2, 0, 0, 0, 0, 0], luminance: [0, 0.2, 0, 0, -0.2, 0, 0, 0] } as ColourMixer;
  return edit;
}

test('a recipe without a process draws exactly as it did before process 2 existed (400 random edits, 60,000 pixels)', () => {
  const next = stream(20261128);
  const source = randomPixels(150, next);
  for (let round = 0; round < 400; round += 1) {
    const edit = randomEdit(next);
    const now = new Uint8ClampedArray(source);
    const then = new Uint8ClampedArray(source);
    applyPhotoEdit(now, edit);
    First.apply(then, edit);
    assert.deepEqual(now, then, `round ${round}: ${JSON.stringify(edit)}`);
  }
  // The classic cases by name, including the extremes.
  for (const edit of [
    { exposure: 5, warmth: 0, colour: 0 }, { exposure: -5, warmth: 0, colour: 0 }, { exposure: 0, warmth: 2, colour: 0, tint: -2 },
    { exposure: 0, warmth: 0, colour: 0, contrast: 2 }, { exposure: 0, warmth: 0, colour: 0, contrast: -2 },
    { exposure: 2.5, warmth: 0.5, colour: 0.4, contrast: 1, highlights: -2, shadows: 2, whites: 1, blacks: -1, vibrance: 1 },
  ] as PhotoEdit[]) {
    const now = new Uint8ClampedArray(source), then = new Uint8ClampedArray(source);
    applyPhotoEdit(now, edit);
    First.apply(then, edit);
    assert.deepEqual(now, then, JSON.stringify(edit));
  }
});

test('process 2 with every slider at rest changes nothing, and counts as no edit', () => {
  const source = randomPixels(500, stream(5));
  const pixels = new Uint8ClampedArray(source);
  const edit: PhotoEdit = { exposure: 0, warmth: 0, colour: 0, process: 2 };
  applyPhotoEdit(pixels, edit);
  assert.deepEqual(pixels, source);
  assert.equal(isNeutralEdit(edit), true);
  assert.equal(isEmptyEdit(edit), true);
  const params = liveParams(edit);
  assert.equal(params.shoulder, 0);
  assert.equal(params.contrastU, 0);
});

test('the shoulder has slope 1 at the knee and reaches white exactly where the source was white', () => {
  for (const peak of [1.02, 1.32, 2, 4, 32]) {
    const bend = shoulderBend(peak);
    assert.ok(bend > 0);
    const at = (x: number) => SHOULDER_KNEE + bend * x / (x + bend);
    assert.ok(Math.abs(at(peak - SHOULDER_KNEE) - 1) < 1e-12, `white lands on white at gain ${peak}`);
    assert.ok(Math.abs((at(1e-7) - SHOULDER_KNEE) / 1e-7 - 1) < 1e-5, `slope 1 at the knee at gain ${peak}`);
  }
  assert.equal(shoulderBend(1), 0);
  assert.equal(shoulderBend(0.5), 0);
});

test('a process 2 lift never blows a highlight that the source still held, and keeps its hue', () => {
  const lift: PhotoEdit = { exposure: 2.5, warmth: 0, colour: 0, process: 2 }; // +1 EV
  const first: PhotoEdit = { exposure: 2.5, warmth: 0, colour: 0 };
  // A grey ramp: every level below white stays below white, the order is kept, and white stays white.
  const ramp = new Uint8ClampedArray(256 * 4);
  for (let v = 0; v < 256; v += 1) ramp.set([v, v, v, 255], v * 4);
  const safe = new Uint8ClampedArray(ramp), clipped = new Uint8ClampedArray(ramp);
  applyPhotoEdit(safe, lift);
  applyPhotoEdit(clipped, first);
  assert.equal(safe[255 * 4], 255, 'white stays white');
  for (let v = 1; v < 256; v += 1) assert.ok(safe[v * 4] >= safe[(v - 1) * 4], `level ${v} keeps its order`);
  const blownFirst = Array.from({ length: 255 }, (_, v) => clipped[v * 4]).filter((value) => value === 255).length;
  const blownSafe = Array.from({ length: 255 }, (_, v) => safe[v * 4]).filter((value) => value === 255).length;
  assert.ok(blownFirst > 60, `the first process blows ${blownFirst} of 255 levels at +1 EV`);
  assert.ok(blownSafe <= 6, `process 2 blows ${blownSafe} (only the last few, by 8-bit rounding)`);
  // Below the knee the lift is exactly the gain asked for: the two processes agree to the last bit.
  const kneeLevel = 110; // 110/255 on screen is about 0.16 in linear light: twice that is under the knee
  for (let v = 0; v <= kneeLevel; v += 1) assert.equal(safe[v * 4], clipped[v * 4], `level ${v} is lifted in full`);

  // A bright orange (a kingfisher's breast): the first process clips red and shifts the colour towards yellow;
  // process 2 keeps the three channels in proportion.
  const orange = new Uint8ClampedArray([235, 150, 60, 255]);
  const kept = new Uint8ClampedArray(orange), shifted = new Uint8ClampedArray(orange);
  applyPhotoEdit(kept, lift);
  applyPhotoEdit(shifted, first);
  const decode = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const ratio = (p: Uint8ClampedArray) => decode(p[1]) / decode(p[0]);
  assert.ok(Math.abs(ratio(kept) - ratio(orange)) < 0.02, `green to red stays ${ratio(orange).toFixed(3)} (got ${ratio(kept).toFixed(3)})`);
  assert.ok(Math.abs(ratio(shifted) - ratio(orange)) > 0.15, 'the first process shifts it');
  assert.ok(kept[0] < 255 && kept[0] > orange[0], 'brighter, and not clipped');
});

test('process 2 contrast is an S-curve: black, mid-grey and white stay put, mid-tones answer as before, nothing clips', () => {
  for (const amount of [0.4, 1, 2]) {
    const slope = 1 + amount * 0.35;
    const u = contrastSharpness(slope);
    assert.ok(Math.abs(u / Math.tanh(u) - slope) < 1e-9, 'the sharpness solves the slope');
    assert.ok(Math.abs(contrastCurve(0, u, false)) < 1e-12 && Math.abs(contrastCurve(1, u, false) - 1) < 1e-12 && Math.abs(contrastCurve(0.5, u, false) - 0.5) < 1e-12);
    const h = 1e-6;
    assert.ok(Math.abs((contrastCurve(0.5 + h, u, false) - contrastCurve(0.5 - h, u, false)) / (2 * h) - slope) < 1e-4, 'slope at mid-grey is the contrast factor');
    // The mirrored curve for a slider below zero: the same fixed points, a gentler middle, and it never turns back.
    const softSlope = 2 - slope;
    assert.ok(Math.abs((contrastCurve(0.5 + h, u, true) - contrastCurve(0.5 - h, u, true)) / (2 * h) - softSlope) < 1e-4);
    let last = -1, lastSoft = -1;
    for (let i = 0; i <= 1000; i += 1) {
      const y = contrastCurve(i / 1000, u, false), soft = contrastCurve(i / 1000, u, true);
      assert.ok(y > last && soft > lastSoft && y >= 0 && y <= 1 + 1e-12 && soft >= -1e-12 && soft <= 1 + 1e-12, `monotonic at ${i}`);
      last = y; lastSoft = soft;
    }
  }
  assert.equal(contrastSharpness(1), 0);

  // On pixels: the first process crushes the ends of a grey ramp to pure black and white; process 2 keeps them apart.
  const ramp = new Uint8ClampedArray(256 * 4);
  for (let v = 0; v < 256; v += 1) ramp.set([v, v, v, 255], v * 4);
  const first = new Uint8ClampedArray(ramp), safe = new Uint8ClampedArray(ramp);
  applyPhotoEdit(first, { exposure: 0, warmth: 0, colour: 0, contrast: 2 });
  applyPhotoEdit(safe, { exposure: 0, warmth: 0, colour: 0, contrast: 2, process: 2 });
  const levels = (p: Uint8ClampedArray) => new Set(Array.from({ length: 256 }, (_, v) => p[v * 4])).size;
  assert.ok(levels(first) < 160, `the first process keeps ${levels(first)} of 256 levels at full contrast`);
  assert.ok(levels(safe) > 195 && levels(safe) - levels(first) >= 40, `process 2 keeps ${levels(safe)}`);
  const pure = (p: Uint8ClampedArray, value: number) => Array.from({ length: 256 }, (_, v) => p[v * 4]).filter((x) => x === value).length;
  assert.ok(pure(first, 0) > 40 && pure(first, 255) > 40, 'the first process sends over 40 dark and 40 bright levels to pure black and white');
  assert.ok(pure(safe, 0) <= 3 && pure(safe, 255) <= 3, 'process 2 sends at most 3 each (8-bit rounding at the very ends)');
  assert.deepEqual([safe[0], safe[255 * 4]], [0, 255]);
  assert.ok(Math.abs(safe[128 * 4] - first[128 * 4]) <= 1, 'mid-grey answers the slider as before');
});

test('process 2 contrast keeps a colour\'s hue where the first process shifts it', () => {
  const hue = (r: number, g: number, b: number) => {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d === 0) return 0;
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  };
  let worstSafe = 0, worstFirst = 0;
  const next = stream(77);
  for (let i = 0; i < 400; i += 1) {
    const colour = [40 + Math.round(next() * 200), 40 + Math.round(next() * 200), 40 + Math.round(next() * 200)];
    if (Math.max(...colour) - Math.min(...colour) < 60) continue; // hue of a near-grey is not meaningful
    const safe = new Uint8ClampedArray([...colour, 255]), first = new Uint8ClampedArray([...colour, 255]);
    applyPhotoEdit(safe, { exposure: 0, warmth: 0, colour: 0, contrast: 1.5, process: 2 });
    applyPhotoEdit(first, { exposure: 0, warmth: 0, colour: 0, contrast: 1.5 });
    const turn = (p: Uint8ClampedArray) => { const d = Math.abs(hue(p[0], p[1], p[2]) - hue(colour[0], colour[1], colour[2])); return Math.min(d, 360 - d); };
    worstSafe = Math.max(worstSafe, turn(safe));
    worstFirst = Math.max(worstFirst, turn(first));
  }
  assert.ok(worstSafe <= 2.5, `process 2 turns a hue by at most ${worstSafe.toFixed(2)} degrees (8-bit rounding)`);
  assert.ok(worstFirst > 8, `the first process turns one by ${worstFirst.toFixed(1)} degrees`);
});

test('the full-precision path draws process 2 the same way as the 8-bit path', () => {
  const source = randomPixels(400, stream(11));
  const edit: PhotoEdit = { exposure: 3, warmth: 0.4, colour: 0.2, contrast: 0.8, highlights: -0.5, shadows: 0.4, process: 2 };
  const eight = new Uint8ClampedArray(source);
  applyPhotoEdit(eight, edit);
  const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const floats = new Float32Array(source.length);
  for (let i = 0; i < source.length; i += 1) floats[i] = i % 4 === 3 ? 1 : decode(source[i] / 255);
  applyPhotoEditLinear(floats, edit);
  for (let i = 0; i < source.length; i += 1) if (i % 4 !== 3) assert.ok(Math.abs(Math.round(floats[i] * 255) - eight[i]) <= 1, `sample ${i}`);
});

test('the 16-bit export carries process 2 and refuses a process it does not know', () => {
  assert.equal(master16Blocker({ exposure: 1, warmth: 0, colour: 0, process: 2 }, undefined), null);
  assert.match(master16Blocker({ exposure: 1, warmth: 0, colour: 0, process: 3 } as unknown as PhotoEdit, undefined) ?? '', /newer tone process/);
});
