/**
 * The graphics processor's start-up self-test, and the fixtures the parity test (tests/v3-dev-gpu-finish.spec.ts) uses.
 * A small synthetic picture (no photo, nothing from disk) is finished on the graphics processor and by the exact CPU
 * finish (master16.ts finishStageRgb16), and the two are compared sample by sample. Pure apart from `runSelfTest`.
 */
import { finishStageRgb16, type Rgb16Image } from '../../core/master16';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import type { GpuFinisher } from './gpuFinish';

/**
 * How far the graphics processor's finish may differ from the exact CPU finish on the screen, per 16-bit sample. One
 * 8-bit screen level is 257 of these; the test allows half of that, so no sample can move by more than one level on
 * screen. The CPU path stays the reference for exports (issue #890: option (a), exports stay exact).
 */
export const SCREEN_TOLERANCE_16 = 128;

/** A deterministic 16-bit test picture: a bright hazy top, gradients, hard edges and fine texture. */
export function fixturePicture(width = 96, height = 64, seed = 1): Rgb16Image {
  const data = new Uint16Array(width * height * 3);
  let h = seed >>> 0;
  const next = () => { h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return h / 4294967296; };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3;
      const u = x / Math.max(1, width - 1), v = y / Math.max(1, height - 1);
      const sky = v < 0.25 ? 0.78 + 0.1 * u : 0;
      const edge = (Math.floor(x / 12) + Math.floor(y / 12)) % 2 ? 0.12 : 0;
      const grain = (next() - 0.5) * 0.04;
      const r = sky || 0.15 + 0.6 * u * (1 - v) + edge + grain;
      const g = sky || 0.1 + 0.5 * v + edge * 0.5 + grain;
      const b = sky ? sky + 0.05 : 0.2 + 0.4 * (1 - u) + grain;
      data[i] = Math.round(Math.min(1, Math.max(0, r)) * 65535);
      data[i + 1] = Math.round(Math.min(1, Math.max(0, g)) * 65535);
      data[i + 2] = Math.round(Math.min(1, Math.max(0, b)) * 65535);
    }
  }
  return { width, height, data };
}

const edit = (fields: Partial<PhotoEdit>): PhotoEdit => ({ ...DEFAULT_EDIT, ...fields });

/** One recipe for every ported step at once: what the start-up self-test runs. */
export const SELF_TEST_EDIT: PhotoEdit = edit({
  exposure: 0.3, warmth: 0.4, colour: 0.5, tint: -0.2, rolloff: 0.5, brightness: 0.4, contrast: 0.5, highlights: -0.6, shadows: 0.5,
  whites: 0.3, blacks: -0.2, vibrance: 0.4, dehaze: 0.5, sharpen: 0.6, texture: 0.5, clarity: 0.4,
  curve: [[0, 0.02], [0.25, 0.2], [0.75, 0.82], [1, 1]],
  mixer: { hue: [0.5, -0.5, 0, 1, 0, -1, 0, 0.5], saturation: [0.5, 0, -0.5, 0.5, 1, -0.5, 0, 0], luminance: [0, 0.5, 0, -0.5, 0, 0.5, 0, -1] },
  grade: { shadows: [220, 0.4], midtones: [40, 0.2], highlights: [50, 0.3], balance: 0.2 },
  calibration: { red: [0.2, 0.1], green: [-0.1, 0.2], blue: [0.3, -0.2] },
  vignette: { amount: -0.5, size: 0.5, blur: 0.4, roundness: 0.3, highlights: 0.5 },
  grain: { amount: 0.4, size: 0.3, roughness: 0.5 },
});

/** The parity test's recipes: each ported step on its own, then together. */
export const PARITY_EDITS: readonly { name: string; edit: PhotoEdit }[] = [
  { name: 'neutral', edit: edit({}) },
  { name: 'tone', edit: edit({ exposure: 0.6, warmth: -0.5, tint: 0.3, contrast: 0.6, highlights: 0.4, shadows: -0.3, whites: -0.4, blacks: 0.5, vibrance: -0.4, colour: -0.6 }) },
  { name: 'brightness and rolloff', edit: edit({ exposure: 1.5, brightness: -0.8, rolloff: 0.8 }) },
  { name: 'monochrome', edit: edit({ colour: -2, contrast: 0.3 }) },
  { name: 'curve and channel curves', edit: edit({ curve: [[0, 0], [0.3, 0.4], [1, 0.95]], channelCurves: { red: [[0, 0.05], [1, 1]], blue: [[0, 0], [0.5, 0.45], [1, 1]] } }) },
  { name: 'mixer', edit: edit({ mixer: SELF_TEST_EDIT.mixer! }) },
  { name: 'grade and calibration', edit: edit({ grade: SELF_TEST_EDIT.grade!, calibration: SELF_TEST_EDIT.calibration! }) },
  { name: 'detail', edit: edit({ sharpen: 1, texture: 0.8, clarity: 0.7 }) },
  { name: 'negative detail', edit: edit({ texture: -0.8, clarity: -0.7 }) },
  { name: 'dehaze', edit: edit({ dehaze: 0.8 }) },
  { name: 'add haze', edit: edit({ dehaze: -0.6 }) },
  { name: 'vignette', edit: edit({ vignette: { amount: -0.8, size: 0.4, roundness: -0.5, feather: 0.2 } }) },
  { name: 'vignette colour and blur', edit: edit({ vignette: { amount: 0.6, size: 0.6, colour: [0.9, 0.7, 0.4], blur: 0.6, highlights: 0.4 } }) },
  { name: 'grain', edit: edit({ grain: { amount: 0.8, size: 0.6, roughness: 1 } }) },
  { name: 'deblur (main processor first, then the shaders)', edit: edit({ deblur: 0.6, dehaze: 0.3, exposure: 0.3, sharpen: 0.5 }) },
  { name: 'everything', edit: SELF_TEST_EDIT },
];

/** over2: samples more than 2/65535 apart, the bound issue #890 floats for a GPU export (option (b)). */
export interface Difference { max: number; mean: number; max8: number; over: number; over2: number }

/** Largest and mean |difference| per 16-bit sample, the largest in 8-bit screen levels, and samples over the tolerance. */
export function compareRgb16(a: Rgb16Image, b: Rgb16Image, tolerance = SCREEN_TOLERANCE_16): Difference {
  if (a.width !== b.width || a.height !== b.height) return { max: 65535, mean: 65535, max8: 255, over: a.data.length, over2: a.data.length };
  let max = 0, sum = 0, max8 = 0, over = 0, over2 = 0;
  for (let i = 0; i < a.data.length; i += 1) {
    const d = Math.abs(a.data[i] - b.data[i]);
    if (d > max) max = d;
    if (d > tolerance) over += 1;
    if (d > 2) over2 += 1;
    sum += d;
    const d8 = Math.abs(Math.round(a.data[i] / 257) - Math.round(b.data[i] / 257));
    if (d8 > max8) max8 = d8;
  }
  return { max, mean: a.data.length ? sum / a.data.length : 0, max8, over, over2 };
}

/** The exact CPU finish of a copy of `stage`. */
export function cpuFinish(stage: Rgb16Image, recipe: PhotoEdit, imageEdge?: number): Rgb16Image {
  const copy: Rgb16Image = { width: stage.width, height: stage.height, data: stage.data.slice() };
  finishStageRgb16(copy, recipe, imageEdge);
  return copy;
}

export interface SelfTestResult { passed: boolean; difference: Difference | null; ms: number; reason?: string }

/** Finish the fixture with SELF_TEST_EDIT on both processors and compare. Never throws. */
export async function runSelfTest(finisher: GpuFinisher): Promise<SelfTestResult> {
  const started = performance.now();
  try {
    const stage = fixturePicture();
    const staged = await finisher.setStage(stage);
    if (!staged.ok) return { passed: false, difference: null, ms: performance.now() - started, reason: staged.reason };
    const gpu = await finisher.readBack(SELF_TEST_EDIT);
    if (!gpu.ok) return { passed: false, difference: null, ms: performance.now() - started, reason: gpu.reason };
    const difference = compareRgb16(gpu.image, cpuFinish(stage, SELF_TEST_EDIT));
    return { passed: difference.over === 0, difference, ms: performance.now() - started, ...(difference.over ? { reason: 'differs' } : {}) };
  } catch (error) {
    return { passed: false, difference: null, ms: performance.now() - started, reason: error instanceof Error ? error.message : String(error) };
  }
}
