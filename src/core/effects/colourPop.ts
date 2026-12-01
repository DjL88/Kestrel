/**
 * Colour pop: keep one thing in colour, turn the rest black and white (the red phone box in a grey street).
 *
 * What stays in colour is either the subject mask, or a colour range picked from a tapped pixel: a hue window with a
 * soft falloff, weighted by chroma so greys and near-greys are never "kept" just because their tiny tint matches,
 * and by saturation (chroma relative to the brightest channel) so a duller colour of nearly the same hue, such as
 * brick or skin beside a red phone box, is not kept with it. Saturation does not change with brightness, so the
 * shaded side of the picked object is still kept.
 * Everything else becomes a channel-mixed monochrome with exactly equal R, G and B (no residual tint).
 */
import {
  type EffectImage, type EffectMask, type FrameWindow, MAX16 as MAX16Import, clamp as clampImport, clamp16 as clamp16Import, featherMask as featherMaskImport, pctToPx as pctToPxImport, smoothstep as smoothstepImport, softBlurReach as softBlurReachImport, wholeFrame as wholeFrameImport,
} from './common';
import {
  type BwPreset, monoValue as monoValueImport,
} from './classicLooks';

// Local copies of imported helpers: some module loaders turn every imported name into a getter call, which is
// slow inside per-pixel loops.
const MAX16 = MAX16Import, clamp = clampImport, clamp16 = clamp16Import, featherMask = featherMaskImport, pctToPx = pctToPxImport, smoothstep = smoothstepImport, softBlurReach = softBlurReachImport, wholeFrame = wholeFrameImport, monoValue = monoValueImport;

export interface ColourTarget {
  /** radians */ hue: number;
  /** 0..1 */ chroma: number;
  /** chroma / brightest channel, 0..1: the same on the lit and shaded sides of one surface */ saturation: number;
}

export interface ColourPopParams {
  /** Keep the subject in colour, or the picked colour wherever it appears. */
  mode: 'subject' | 'colour';
  /** Tapped point, 0..1 of width and height (colour mode). */
  pick?: { x: number; y: number };
  /** The colour resolved from `pick` before strips are run; filled in by resolveColourPick. */
  target?: ColourTarget;
  /** 0..100: how far the rest goes to black and white. */
  strength: number;
  /** 0..100: softness of the kept area's edge (subject feather, or hue falloff in colour mode). */
  softEdge: number;
  preset: BwPreset;
}

export const COLOUR_POP_DEFAULTS: ColourPopParams = { mode: 'subject', strength: 100, softEdge: 30, preset: 'neutral' };

/** Pixels with less chroma than this (share of full scale) are never kept: they read as grey. */
export const CHROMA_FLOOR = 0.035;
const CHROMA_FULL = 0.09;
/** Relative saturation difference still counted as the picked colour. */
const SAT_INNER = 0.12;

/** Opponent hue and chroma of an encoded RGB triple (0..65535). */
export function hueChroma(r: number, g: number, b: number): ColourTarget {
  const a = (r - 0.5 * (g + b)) / MAX16;
  const bb = (0.8660254 * (g - b)) / MAX16;
  const chroma = Math.hypot(a, bb);
  const top = Math.max(r, g, b) / MAX16;
  return { hue: Math.atan2(bb, a), chroma, saturation: top > 0 ? Math.min(1, chroma / top) : 0 };
}

/** Average colour of a 5 × 5 patch around the tapped point, or null if it is too grey to pick. */
export function resolveColourPick(image: EffectImage, pick: { x: number; y: number }): ColourTarget | null {
  const { width: w, height: h, data: d } = image;
  const cx = clamp(Math.floor(pick.x * w), 0, w - 1), cy = clamp(Math.floor(pick.y * h), 0, h - 1);
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = Math.max(0, cy - 2); y <= Math.min(h - 1, cy + 2); y += 1) {
    for (let x = Math.max(0, cx - 2); x <= Math.min(w - 1, cx + 2); x += 1) {
      const i = (y * w + x) * 3; r += d[i]; g += d[i + 1]; b += d[i + 2]; n += 1;
    }
  }
  const t = hueChroma(r / n, g / n, b / n);
  return t.chroma < CHROMA_FLOOR ? null : t;
}

/** How much of a pixel's colour to keep for the picked target, 0..1. */
export function colourKeep(r: number, g: number, b: number, target: ColourTarget, softEdge: number): number {
  const p = hueChroma(r, g, b);
  let dh = Math.abs(p.hue - target.hue);
  if (dh > Math.PI) dh = 2 * Math.PI - dh;
  const soft = clamp(softEdge / 100, 0, 1);
  const inner = ((6 + 8 * soft) * Math.PI) / 180;
  const fall = ((8 + 40 * soft) * Math.PI) / 180;
  const hueW = 1 - smoothstep(inner, inner + fall, dh);
  const chromaW = smoothstep(CHROMA_FLOOR, Math.max(CHROMA_FULL, CHROMA_FLOOR + 0.3 * target.chroma), p.chroma);
  // Relative saturation difference from the picked colour. Within SAT_INNER it is the same colour (lighting and
  // paint texture vary this much); past the falloff, which softEdge widens, it is a duller or stronger colour of
  // similar hue and is not kept.
  const satDev = target.saturation > 0 ? Math.abs(p.saturation - target.saturation) / target.saturation : 0;
  const satW = 1 - smoothstep(SAT_INNER, SAT_INNER + 0.06 + 0.14 * soft, satDev);
  return hueW * chromaW * satW;
}

/** Feather (pixels) of the subject mask for this softEdge. */
const subjectFeather = (softEdge: number, frame: FrameWindow) => pctToPx(0.05 + 0.45 * (softEdge / 100), frame);
export const colourPopReach = (params: ColourPopParams, frame: FrameWindow) =>
  (params.mode === 'subject' ? softBlurReach(subjectFeather(params.softEdge, frame)) : 0);

export function colourPop(image: EffectImage, mask: EffectMask | null, params: ColourPopParams, frame: FrameWindow = wholeFrame(image)): EffectImage {
  const { width: w, height: h, data: d } = image;
  const keep = params.mode === 'subject' && mask ? featherMask(mask.data, w, h, subjectFeather(params.softEdge, frame)) : null;
  const target = params.mode === 'colour' ? params.target : undefined;
  const s = clamp(params.strength / 100, 0, 1);
  const out = new Uint16Array(d.length);
  for (let i = 0, p = 0; i < d.length; i += 3, p += 1) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const k = keep ? keep[p] : target ? colourKeep(r, g, b, target, params.softEdge) : 0;
    const grey = monoValue(r, g, b, params.preset);
    const m = s * (1 - k);
    out[i] = clamp16(r + (grey - r) * m);
    out[i + 1] = clamp16(g + (grey - g) * m);
    out[i + 2] = clamp16(b + (grey - b) * m);
  }
  return { width: w, height: h, data: out };
}
