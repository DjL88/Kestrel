/**
 * Colour-vision support for InFlight V4: simulate how a picture looks with red-green or blue-yellow colour vision, and
 * find colours in the picture that may look alike to someone with that colour vision, so the helper can say so in
 * words ("The orange beak and the green grass may look alike with red-green colour vision.").
 *
 * Simulation: Machado, Oliveira and Fernandes (2009) full-severity matrices, applied to linear sRGB. Red-green uses the
 * deuteranopia matrix (the most common form); protanopia is close enough for advice. Blue-yellow uses tritanopia.
 * Pure maths, no DOM, no model. It describes how colours may look; it never says a colour in the photo is wrong.
 */
import { familyOf, toOklab, type ColourFamily } from './colourCheck';

export type VisionMode = 'off' | 'red-green' | 'blue-yellow';

/** Row-major 3×3 matrices for linear RGB. */
export const VISION_MATRICES: Record<Exclude<VisionMode, 'off'>, readonly number[]> = {
  'red-green': [
    0.367322, 0.860646, -0.227968,
    0.280085, 0.672501, 0.047413,
    -0.01182, 0.04294, 0.968881,
  ],
  'blue-yellow': [
    1.255528, -0.076749, -0.178779,
    -0.078411, 0.930809, 0.147602,
    0.004733, 0.691367, 0.3039,
  ],
};

/** The matrix as the 20 values of an SVG feColorMatrix (applied with color-interpolation-filters="linearRGB"). */
export function svgMatrixValues(mode: Exclude<VisionMode, 'off'>): string {
  const m = VISION_MATRICES[mode];
  return [m[0], m[1], m[2], 0, 0, m[3], m[4], m[5], 0, 0, m[6], m[7], m[8], 0, 0, 0, 0, 0, 1, 0].join(' ');
}

const LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const c = i / 255;
  LINEAR[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
const toSrgb8 = (v: number) => {
  const c = Math.min(1, Math.max(0, v));
  return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
};

/** One sRGB colour (0–255) as it may look with the given colour vision. */
export function simulateColour(mode: Exclude<VisionMode, 'off'>, r8: number, g8: number, b8: number): [number, number, number] {
  const m = VISION_MATRICES[mode];
  const r = LINEAR[r8 | 0], g = LINEAR[g8 | 0], b = LINEAR[b8 | 0];
  return [
    toSrgb8(m[0] * r + m[1] * g + m[2] * b),
    toSrgb8(m[3] * r + m[4] * g + m[5] * b),
    toSrgb8(m[6] * r + m[7] * g + m[8] * b),
  ];
}

/** A colour present in the picture: its family, share of the picture and mean sRGB. */
export interface ColourPatch {
  family: ColourFamily;
  share: number;
  rgb: [number, number, number];
}

/** Two colours in the picture that are clearly different normally but close with this colour vision. */
export interface ColourConfusion {
  mode: Exclude<VisionMode, 'off'>;
  first: ColourPatch;
  second: ColourPatch;
  /** OKLab distance normally and as simulated. */
  normalDistance: number;
  simulatedDistance: number;
}

/** A colour family must cover this share of the picture to be worth a note. */
const MIN_SHARE = 0.03;
/** Normally this far apart in OKLab: two colours a person would call different. */
const MIN_NORMAL_DISTANCE = 0.1;
/** Simulated this close: likely to look alike. */
const MAX_SIMULATED_DISTANCE = 0.09;

const NEUTRAL: ReadonlySet<ColourFamily> = new Set(['grey', 'black', 'white']);

const distance = (p: readonly number[], q: readonly number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/** Families of every pixel (null for neutral pixels), sampled at the given step. */
export function familyMap(data: Uint8ClampedArray | Uint8Array, width: number, height: number): (ColourFamily | null)[] {
  const out: (ColourFamily | null)[] = new Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const [L, a, b] = toOklab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    const family = familyOf(L, a, b);
    out[i] = NEUTRAL.has(family) ? null : family;
  }
  return out;
}

/** The main colours of a picture (RGBA, any size; small previews are enough). */
export function colourPatches(data: Uint8ClampedArray | Uint8Array, width: number, height: number): ColourPatch[] {
  const total = width * height;
  if (total === 0) return [];
  const sums = new Map<ColourFamily, { n: number; r: number; g: number; b: number }>();
  const families = familyMap(data, width, height);
  for (let i = 0; i < total; i += 1) {
    const family = families[i];
    if (!family) continue;
    const s = sums.get(family) ?? { n: 0, r: 0, g: 0, b: 0 };
    s.n += 1; s.r += data[i * 4]; s.g += data[i * 4 + 1]; s.b += data[i * 4 + 2];
    sums.set(family, s);
  }
  return [...sums.entries()]
    .map(([family, s]) => ({ family, share: s.n / total, rgb: [Math.round(s.r / s.n), Math.round(s.g / s.n), Math.round(s.b / s.n)] as [number, number, number] }))
    .filter((patch) => patch.share >= MIN_SHARE)
    .sort((p, q) => q.share - p.share);
}

/** Pairs of the picture's main colours that may look alike with the given colour vision, most covered first. */
export function findConfusions(patches: readonly ColourPatch[], mode: Exclude<VisionMode, 'off'>): ColourConfusion[] {
  const found: ColourConfusion[] = [];
  for (let i = 0; i < patches.length; i += 1) {
    for (let j = i + 1; j < patches.length; j += 1) {
      const first = patches[i], second = patches[j];
      const normal = distance(toOklab(...first.rgb), toOklab(...second.rgb));
      if (normal < MIN_NORMAL_DISTANCE) continue;
      const simulated = distance(toOklab(...simulateColour(mode, ...first.rgb)), toOklab(...simulateColour(mode, ...second.rgb)));
      if (simulated > MAX_SIMULATED_DISTANCE) continue;
      found.push({ mode, first, second, normalDistance: normal, simulatedDistance: simulated });
    }
  }
  return found.sort((p, q) => Math.min(q.first.share, q.second.share) - Math.min(p.first.share, p.second.share));
}
