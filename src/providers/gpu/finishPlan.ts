/**
 * What the graphics processor's finish (S2 in issue #890's plan, "Edit pipeline on Rust + GPU") does for one recipe, as
 * plain numbers the WGSL shaders in finishShaders.ts read. Pure: no device, unit-tested in Node (finishPlan.test.ts).
 *
 * The reference is `finishStageRgb16` in src/core/master16.ts: dehaze, capture detail, whole-photo tone and colour,
 * texture/clarity/sharpening, masks, then vignette and grain. The shaders follow it step for step, including the
 * rounding to whole 16-bit samples between steps, so the graphics processor's picture differs from the exact one only
 * by f32 rounding (measured by the self-test and tests/v3-dev-gpu-finish.spec.ts).
 *
 * Not ported, and so kept on the main processor:
 *   - masks (local adjustments, subject denoise pairs): the whole finish runs on the main processor;
 *   - capture sharpening and deblur: the main processor runs dehaze and capture detail first, and the graphics processor
 *     starts at tone (`cpuBefore`).
 * A picture larger than GPU_MAX_PIXELS also stays on the main processor (the 100% view's own tiles are a later step).
 */
import { lutIsOn } from '../../core/cubeLut';
import { CURVE_LUT_SIZE } from '../../core/curveMixer';
import { hasGlow } from '../../core/glow';
import { hasZoomBurst } from '../../core/zoomBurstEdit';
import { airlightGrid, ADD_STRENGTH, DARK_RADIUS, MIN_TRANSMISSION, STRENGTH, validDehaze } from '../../core/dehaze';
import { hasCaptureDetail } from '../../core/captureSharpen';
import { finishingPlan, hasFinishing } from '../../core/finishing';
import { maskIsActive } from '../../core/maskTypes';
import { isDenoisePair } from '../../core/subjectDenoise16';
import { detailParams, editParams, hasDetail, isNeutralTone, type PhotoEdit } from '../../core/photoEdits';

/**
 * Largest picture the graphics processor finishes: four rgba32float working pictures (64 bytes a pixel) plus the packed
 * 16-bit input, about 590 MB at this size. A 4K screen (8.3 MP) fits; a 45 MP full-size picture does not.
 */
export const GPU_MAX_PIXELS = 8_400_000;
/** Each dispatch covers at most this square, so no single submission runs near the ~2 s Windows graphics timeout. */
export const GPU_TILE_EDGE = 2048;

export type GpuFinishUnsupported = 'masks' | 'lut' | 'glow' | 'zoom-burst' | 'too-large' | 'empty';

/** Offsets into the static table buffer (`staticTables`). */
export const TABLE = {
  toLinear: 0, // 65536: master16's TO_LINEAR, 16-bit sample to linear light
  encodeFine: 65536, // 65537: photoEdits' encodeLinear table (linear light to display, read with interpolation)
  encodeLuma: 65536 + 65537, // 16385: photoEdits' brightness tables (nearest entry)
  decodeLuma: 65536 + 65537 + 16385,
  length: 65536 + 65537 + 16385 + 16385,
} as const;

/** Layout of the tone parameters (`tone` below); the WGSL reads the same indices. */
export const TONE = {
  gain: 0, brightness: 3, colour: 4, contrast: 5, highlights: 6, shadows: 7, blackPoint: 8, whitePoint: 9, vibrance: 10,
  useShoulder: 11, knee: 12, head: 13, useCalib: 14, calib: 15, useMixer: 24, mixer: 25, useGrade: 49, grade: 50,
  curveMode: 60, length: 64,
} as const;

/** Layout of the finishing parameters; the WGSL reads the same indices. */
export const FINISH = {
  useVignette: 0, stops: 1, start: 2, end: 3, useColour: 4, colour: 5, mix: 8, roundness: 9, highlights: 10, circle: 11,
  longW: 12, longH: 13, fdx: 14, fdy: 15, useGrain: 16, grainAmount: 17, roughness: 18, useSoft: 19, length: 20,
} as const;

export interface GpuFinishPlan {
  width: number;
  height: number;
  /** The main processor runs dehaze and capture detail (`finishBeforeToneRgb16`) first; the shaders start at tone. */
  cpuBefore: boolean;
  /** Dehaze on the graphics processor. The airlight comes from block sums of the stage (S1b, see gpuFinish.ts). */
  dehaze: { amount: number; boxRadius: number; omega: number; k: number } | null;
  tone: Float32Array | null;
  /** Three CURVE_LUT_SIZE tables (master, or master then channel curve, per channel). */
  curves: Float32Array;
  detail: { sharpen: number; texture: number; clarity: number; radii: [number, number, number] } | null;
  finishing: {
    params: Float32Array;
    /** Box radius of the vignette's edge blur (three passes each way, in whole samples like blurInterleaved), 0 for none. */
    blurRadius: number;
    /** Per column and per row: grain lattice cell and fraction for the base layer, then the rough layer (f64 on the CPU). */
    columns: Float32Array;
    rows: Float32Array;
  } | null;
  /** Steps the shaders do not cover and the main processor does instead, for the readout and the PR. */
  onMainProcessor: string[];
}

export type PlanResult = { ok: true; plan: GpuFinishPlan } | { ok: false; reason: GpuFinishUnsupported };

const needsMasks = (edit: PhotoEdit) => {
  const masks = edit.masks ?? [];
  return masks.some(maskIsActive) || masks.some((mask, i) => i + 1 < masks.length && isDenoisePair(mask, masks[i + 1]));
};

/**
 * Whether a `width` by `height` stage may be uploaded at all, checked before anything is allocated on the graphics
 * processor: within GPU_MAX_PIXELS, within the device's texture edge, and with its packed 16-bit samples (6 bytes a
 * pixel) within one storage-buffer binding.
 */
export function stageFits(width: number, height: number, limits: { maxTextureDimension2D: number; maxStorageBufferBindingSize: number }): { ok: true } | { ok: false; reason: 'empty' | 'too-large' } {
  if (!(width > 0 && height > 0) || !Number.isInteger(width) || !Number.isInteger(height)) return { ok: false, reason: 'empty' };
  if (width * height > GPU_MAX_PIXELS) return { ok: false, reason: 'too-large' };
  if (width > limits.maxTextureDimension2D || height > limits.maxTextureDimension2D) return { ok: false, reason: 'too-large' };
  if (Math.ceil((width * height * 6) / 4) * 4 > limits.maxStorageBufferBindingSize) return { ok: false, reason: 'too-large' };
  return { ok: true };
}

/** The plan for `finishStageRgb16(image, edit, imageEdge)` on a `width` by `height` stage. */
export function planGpuFinish(edit: PhotoEdit, width: number, height: number, imageEdge = Math.max(width, height)): PlanResult {
  if (!(width > 0 && height > 0)) return { ok: false, reason: 'empty' };
  if (width * height > GPU_MAX_PIXELS) return { ok: false, reason: 'too-large' };
  if (needsMasks(edit)) return { ok: false, reason: 'masks' };
  // A .cube LUT is not ported to the graphics processor: the exact CPU finish runs, so the screen matches every export.
  if (lutIsOn(edit.lut)) return { ok: false, reason: 'lut' };
  // Glow (src/core/glow.ts) is not ported to the shaders: the whole finish stays on the main processor.
  if (hasGlow(edit.glow)) return { ok: false, reason: 'glow' };
  // Zoom burst is not ported either.
  if (hasZoomBurst(edit.zoomBurst)) return { ok: false, reason: 'zoom-burst' };
  const onMainProcessor: string[] = [];
  const cpuBefore = hasCaptureDetail(edit);
  if (cpuBefore) onMainProcessor.push('dehaze and capture detail (capture sharpening is not ported)');
  let dehaze: GpuFinishPlan['dehaze'] = null;
  if (!cpuBefore && validDehaze(edit.dehaze) && edit.dehaze !== 0) {
    // applyDehaze's own edge is the stage's long edge (finishBeforeToneRgb16 passes none), and its box blur rounds radius/√3.
    const edge = Math.max(width, height);
    dehaze = {
      amount: edit.dehaze,
      boxRadius: Math.max(1, Math.round(Math.max(1, DARK_RADIUS * edge) / Math.sqrt(3))),
      omega: edit.dehaze * STRENGTH, k: -edit.dehaze * ADD_STRENGTH,
    };
  }
  const p = editParams(edit);
  let tone: Float32Array | null = null;
  const curves = new Float32Array(3 * CURVE_LUT_SIZE);
  if (!isNeutralTone(edit)) {
    tone = new Float32Array(TONE.length);
    tone.set(p.channelGain, TONE.gain);
    tone[TONE.brightness] = p.brightness; tone[TONE.colour] = p.colour; tone[TONE.contrast] = p.contrast;
    tone[TONE.highlights] = p.highlights; tone[TONE.shadows] = p.shadows; tone[TONE.blackPoint] = p.blackPoint;
    tone[TONE.whitePoint] = p.whitePoint; tone[TONE.vibrance] = p.vibrance;
    if (p.shoulder) { tone[TONE.useShoulder] = 1; tone[TONE.knee] = p.shoulder.knee; tone[TONE.head] = p.shoulder.head; }
    if (p.calibration) { tone[TONE.useCalib] = 1; tone.set(p.calibration, TONE.calib); }
    if (p.mixer) { tone[TONE.useMixer] = 1; tone.set(p.mixer, TONE.mixer); }
    if (p.grade) { tone[TONE.useGrade] = 1; tone.set(p.grade, TONE.grade); }
    if (p.channelLuts) {
      tone[TONE.curveMode] = 2;
      p.channelLuts.forEach((lut, c) => curves.set(lut, c * CURVE_LUT_SIZE));
    } else if (p.curve) {
      tone[TONE.curveMode] = 1;
      curves.set(p.curve, 0);
    }
  }
  let detail: GpuFinishPlan['detail'] = null;
  if (hasDetail(edit)) {
    const d = detailParams(edit, imageEdge);
    detail = { sharpen: d.sharpen, texture: d.texture, clarity: d.clarity, radii: [d.sharpenRadius, d.textureRadius, d.clarityRadius] };
  }
  return { ok: true, plan: { width, height, cpuBefore, dehaze, tone, curves, detail, finishing: finishingFor(edit, width, height), onMainProcessor } };
}

function finishingFor(edit: PhotoEdit, width: number, height: number): GpuFinishPlan['finishing'] {
  if (!hasFinishing(edit)) return null;
  // applyFinishingRgb16: the whole framed photo, its own long edge.
  const f = finishingPlan(edit, width, height, { aspect: height / width, view: { x: 0, y: 0, w: 1, h: 1 } }, Math.max(width, height));
  const params = new Float32Array(FINISH.length);
  if (f.vignette) {
    params[FINISH.useVignette] = 1;
    params[FINISH.stops] = f.vignette.stops; params[FINISH.start] = f.vignette.start; params[FINISH.end] = f.vignette.end;
    if (f.vignette.colour) { params[FINISH.useColour] = 1; params.set(f.vignette.colour, FINISH.colour); }
    params[FINISH.mix] = f.vignette.mix; params[FINISH.roundness] = f.vignette.roundness;
    params[FINISH.highlights] = f.vignette.highlights; params[FINISH.circle] = f.vignette.circle;
  }
  params[FINISH.longW] = f.longW; params[FINISH.longH] = f.longH; params[FINISH.fdx] = f.fdx; params[FINISH.fdy] = f.fdy;
  const columns = new Float32Array(width * 4);
  const rows = new Float32Array(height * 4);
  if (f.grain) {
    params[FINISH.useGrain] = 1; params[FINISH.grainAmount] = f.grain.amount; params[FINISH.roughness] = f.grain.roughness;
    // The lattice cell and fraction in f64, as finishPixel computes them, so f32 positions cannot move a grain cell.
    const fill = (out: Float32Array, count: number, d: number, long: number) => {
      for (let i = 0; i < count; i += 1) {
        const g = (f.fx0 + (i + 0.5) * d) * long * f.grain!.cells;
        const rough = g * 2.7 + (out === columns ? 101.3 : 57.9);
        out[i * 4] = Math.floor(g); out[i * 4 + 1] = g - Math.floor(g);
        out[i * 4 + 2] = Math.floor(rough); out[i * 4 + 3] = rough - Math.floor(rough);
      }
    };
    fill(columns, width, f.fdx, f.longW);
    fill(rows, height, f.fdy, f.longH);
  }
  params[FINISH.useSoft] = f.blurRadius ? 1 : 0;
  // blurInterleaved's box radius for the edge blur.
  const blurRadius = f.blurRadius ? Math.max(1, Math.round(f.blurRadius / Math.sqrt(3))) : 0;
  return { params, blurRadius, columns, rows };
}

let tables: Float32Array | null = null;
/**
 * The lookup tables the CPU finish reads (master16 TO_LINEAR, photoEdits' encode and brightness tables), built with the
 * same formulas into the same f32 tables, so the graphics processor reads the very values the main processor does.
 */
export function staticTables(): Float32Array {
  if (tables) return tables;
  const t = new Float32Array(TABLE.length);
  for (let i = 0; i < 65536; i += 1) {
    const v = i / 65535;
    t[TABLE.toLinear + i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }
  for (let i = 0; i <= 65536; i += 1) {
    const v = i / 65536;
    t[TABLE.encodeFine + i] = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  }
  for (let i = 0; i <= 16384; i += 1) {
    const v = i / 16384;
    t[TABLE.encodeLuma + i] = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
    t[TABLE.decodeLuma + i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }
  tables = t;
  return t;
}

/** The airlight block grid the block-sum shader fills (dehaze.ts `airlightGrid`). */
export const airlightBlocks = airlightGrid;

/** Tiles of at most `edge` square covering a `width` by `height` picture, row by row. */
export function tilesFor(width: number, height: number, edge = GPU_TILE_EDGE): { x: number; y: number; w: number; h: number }[] {
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (let y = 0; y < height; y += edge) for (let x = 0; x < width; x += edge) out.push({ x, y, w: Math.min(edge, width - x), h: Math.min(edge, height - y) });
  return out;
}

/** Transmission floor, for the shader constants. */
export const DEHAZE_MIN_TRANSMISSION = MIN_TRANSMISSION;
