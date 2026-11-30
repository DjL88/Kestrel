/**
 * The automatic edit: a few measured, conventional changes, each explained in one line. It aims for what a careful
 * photographer does first: set the exposure of the subject, keep highlight detail, open the shadows a little, add
 * modest presence and colour, and reduce noise in proportion to what is measured. It never changes white balance on
 * its own (a guess at "true" colour is not ours to make) and never crops.
 */
import { NEUTRAL, ORIGINAL, type Box, type Recipe } from '../engine/types';
import { SRGB_TO_LINEAR } from './colour';

export interface AutoInput {
  /** Small sRGB copy of the original (≤ 512 px). */
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  subject: Box | null;
  subjectTrusted: boolean;
  noiseSigma: number | null;
  iso?: number;
}

export interface AutoResult { recipe: Recipe; notes: string[] }

const round = (v: number, step = 0.05) => Math.round(v / step) * step;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function percentile(values: Float32Array, p: number): number {
  const sorted = Float32Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
}

/** A slider amount as people read it: +0.60, −0.40. */
const sign = (v: number) => `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}`;

export function autoEdit(input: AutoInput): AutoResult {
  const { data, width, height } = input;
  const n = width * height;
  const Y = new Float32Array(n);
  for (let i = 0; i < n; i += 1) Y[i] = 0.2126 * SRGB_TO_LINEAR[data[i * 4]] + 0.7152 * SRGB_TO_LINEAR[data[i * 4 + 1]] + 0.0722 * SRGB_TO_LINEAR[data[i * 4 + 2]];
  const notes: string[] = [];
  const sliders = { ...NEUTRAL };

  // Exposure: from the subject when we trust it, else the whole picture's middle (log average).
  let subjectY: number | null = null;
  if (input.subject && input.subjectTrusted) {
    const b = input.subject;
    const values: number[] = [];
    for (let y = Math.floor(b.y * height); y < Math.min(height, Math.ceil((b.y + b.h) * height)); y += 1) {
      for (let x = Math.floor(b.x * width); x < Math.min(width, Math.ceil((b.x + b.w) * width)); x += 1) values.push(Y[y * width + x]);
    }
    if (values.length > 20) subjectY = percentile(Float32Array.from(values), 0.6);
  }
  let logSum = 0;
  for (let i = 0; i < n; i += 1) logSum += Math.log2(Y[i] + 1 / 1024);
  const keyY = 2 ** (logSum / n);
  const p99 = percentile(Y, 0.99), p01 = percentile(Y, 0.01);
  const lowKey = subjectY !== null && keyY < subjectY * 0.35;
  const target = subjectY !== null ? 0.2 : lowKey ? 0.1 : 0.16;
  const measured = subjectY ?? keyY;
  let ev = clamp(Math.log2(target / Math.max(1e-4, measured)), -1.5, 2);
  // Never push the brightest important areas far past white.
  const headroom = Math.log2(0.98 / Math.max(1e-4, p99)) + 1.2;
  ev = Math.min(ev, Math.max(0, headroom));
  // Never darken a naturally bright scene (white birds, snow, sky) towards grey: darken by at most a third of a stop
  // unless the brightest areas are at white and need it.
  if (ev < 0) ev = Math.max(ev, Math.min(-0.3, Math.log2(0.9 / Math.max(1e-4, p99))));
  if (Math.abs(ev) >= 0.15) {
    sliders.exposure = round(ev);
    notes.push(subjectY !== null
      ? `Exposure ${sign(sliders.exposure)} — subject was too ${sliders.exposure > 0 ? 'dark' : 'bright'}`
      : `Exposure ${sign(sliders.exposure)} — picture was too ${sliders.exposure > 0 ? 'dark' : 'bright'}`);
  }

  // Highlights: bring back detail when the brightest 1% would sit at or past white.
  const brightAfter = p99 * 2 ** sliders.exposure;
  if (brightAfter > 0.75) {
    sliders.highlights = round(-clamp((brightAfter - 0.75) * 1.6 + 0.2, 0.2, 0.8));
    notes.push(`Highlights ${sign(sliders.highlights)} — keeps bright detail`);
  }
  // Shadows: open the deepest tones a little unless the picture is deliberately low key.
  const darkAfter = p01 * 2 ** sliders.exposure;
  if (!lowKey && darkAfter < 0.01) {
    sliders.shadows = round(clamp((0.01 - darkAfter) * 30 + 0.1, 0.1, 0.4));
    notes.push(`Shadows ${sign(sliders.shadows)} — opens dark areas`);
  }
  // Presence: modest, like a careful first pass.
  sliders.clarity = 0.1; sliders.vibrance = 0.15;
  notes.push('Clarity +0.10 — a little depth');
  notes.push('Vibrance +0.15 — gentle colour');

  // Noise: in proportion to what is measured, never more than needed.
  const sigma = input.noiseSigma ?? 0;
  if (sigma > 1.5 || (input.iso ?? 0) >= 3200) {
    sliders.noise = round(clamp((sigma - 1) / 6 + ((input.iso ?? 0) >= 6400 ? 0.15 : 0), 0.1, 0.7));
    sliders.colourNoise = round(clamp(sliders.noise + 0.1, 0.2, 0.8));
    notes.push(`Noise ${Math.round(sliders.noise * 100)}% — ${input.iso ? `grain at ISO ${input.iso.toLocaleString('en-GB')}` : 'grain in smooth areas'}`);
  }
  sliders.sharpen = sigma > 4 ? 0.15 : 0.3;
  notes.push(`Sharpen ${Math.round(sliders.sharpen * 100)}% — edges only${sigma > 4 ? ', light for noise' : ''}`);

  return { recipe: { ...ORIGINAL, sliders }, notes };
}
