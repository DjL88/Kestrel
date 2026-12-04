/**
 * InFlight V3 "Places": the three worded checks on Edit's Auto tab, Focus, Light and Colour (spec section 3, Edit;
 * P2). Each is an icon plus a word verdict, a sentence, and an optional "Show on photo" evidence grid (sharpest areas as
 * dashed squares, clipping hatched), never colour alone.
 *
 * Model-free: V3's classical measures (cullSignals, through V3Measures), the classical subject box and confidence, and
 * the proxy picture (RGBA, at most 2048 px). Colour goes through src/core/colourCheck.ts. Clipped sky comes from
 * src/core/clippedSky.ts when the caller has measured it.
 *
 * Honest words: the wording is measured and hedged ("Detail on subject: high", "Sharpest in its burst"). Without a
 * trusted subject, detail on the subject is "not measured": unknown stays unknown. The word "eye" never appears.
 *
 * Pure: no DOM. Unit-tested in photoChecks.test.ts.
 */
import { checkColour, type ColourFinding, type PaletteEntry } from './colourCheck';
import type { SkyClipReport } from './clippedSky';
import { shareWords } from './clippedSky';
import { explainLight, type EditAdvice } from './explainEdit';

export type CheckId = 'focus' | 'light' | 'colour';
/** ok: nothing to do; look: worth a look; unknown: not measured. Shown as an icon AND a word, never colour alone. */
export type CheckStatus = 'ok' | 'look' | 'unknown';

/** A grid of evidence for "Show on photo": one byte per cell (255 = strongest). */
export interface EvidenceGrid {
  w: number;
  h: number;
  cells: Uint8Array;
  /** How to draw it: the sharpest areas as dashed squares, clipping hatched. */
  style: 'dashed-squares' | 'hatched';
  /** i18n key of the legend written beside the photo. */
  legendKey: string;
}

export interface CheckLine { key: string; values?: Record<string, string | number> }

export interface PhotoCheck {
  id: CheckId;
  status: CheckStatus;
  /** The headline sentence. */
  line: CheckLine;
  /** Up to two further plain lines. */
  notes: CheckLine[];
  evidence: EvidenceGrid | null;
  /** Main colour families of the displayed sample, in area order. Only provided by the Colour check. */
  palette?: readonly PaletteEntry[];
  /** An action the line offers: the clipped-sky Fix. */
  action?: 'skyFix';
  /** X10: why, with a measured number, and the one undoable step (src/core/explainEdit.ts). Only on a "look" line. */
  advice?: EditAdvice;
}

/** What the checks read. Every field may be missing; a missing measure is said as not measured. */
export interface PhotoChecksInput {
  /** V3Measures (contract.ts), or the fields of it these checks use. */
  measures?: {
    peakSharpness?: number; focusSharpness?: number | null; clippedHighlights?: number; clippedShadows?: number; noise?: number;
  } | null;
  /** The classical subject: its box (fractions of the picture) and confidence. */
  subject?: { box: { x: number; y: number; w: number; h: number }; confidence: 'high' | 'medium' | 'low' } | null;
  /** Subject weights at the proxy's size, 0..1, for the colour check's subject line. */
  subjectWeights?: Float32Array | null;
  /** The proxy picture (RGBA 8-bit, display-encoded). */
  proxy?: { data: Uint8ClampedArray; width: number; height: number } | null;
  /** The photo's burst: its size and where it ranks by sharpness (0 = sharpest). */
  burst?: { size: number; sharpnessRank: number } | null;
  /** The clipped-sky measure (clippedSky.ts), when the caller has one. */
  sky?: SkyClipReport | null;
  /** The person chose black and white: no colour is intended. */
  blackAndWhite?: boolean;
}

export type DetailLevel = 'high' | 'medium' | 'low';

/** Detail thresholds on the noise-corrected 90th-percentile Laplacian (8-bit units) inside the subject box. */
export const DETAIL_HIGH = 20;
export const DETAIL_MEDIUM = 8;
/** With no picture: thresholds on V3Measures.focusSharpness (0..1). */
export const SHARPNESS_HIGH = 0.6;
export const SHARPNESS_MEDIUM = 0.35;
/** Light: a share of the picture clipped to white that is worth a look, and one in the subject. */
export const HIGHLIGHT_LOOK = 0.005;
export const SUBJECT_CLIP_LOOK = 0.002;
export const SHADOW_LOOK = 0.02;
/** A sky share that looks white and is worth the Fix. */
export const SKY_LOOK = 0.005;

const GRID_EDGE = 16;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function validProxy(p: PhotoChecksInput['proxy']): p is NonNullable<PhotoChecksInput['proxy']> {
  return !!p && Number.isSafeInteger(p.width) && Number.isSafeInteger(p.height) && p.width >= 8 && p.height >= 8 && p.data.length === p.width * p.height * 4;
}

function trusted(subject: PhotoChecksInput['subject']) {
  if (!subject || subject.confidence === 'low') return null;
  const { x, y, w, h } = subject.box;
  return [x, y, w, h].every(finite) && w > 0.005 && h > 0.005 && x >= -1e-6 && y >= -1e-6 && x + w <= 1 + 1e-6 && y + h <= 1 + 1e-6 ? subject.box : null;
}

/** Luma (0..255) of the proxy. */
function lumaOf(p: NonNullable<PhotoChecksInput['proxy']>): Float32Array {
  const out = new Float32Array(p.width * p.height);
  for (let i = 0, j = 0; i < out.length; i += 1, j += 4) out[i] = 0.2126 * p.data[j] + 0.7152 * p.data[j + 1] + 0.0722 * p.data[j + 2];
  return out;
}

/** |Laplacian| of the luma, 0 on the one-pixel border. */
function laplacian(luma: Float32Array, width: number, height: number): Float32Array {
  const out = new Float32Array(luma.length);
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const i = y * width + x;
    out[i] = Math.abs(4 * luma[i] - luma[i - 1] - luma[i + 1] - luma[i - width] - luma[i + width]);
  }
  return out;
}

/**
 * The noise floor of |Laplacian| for a noise sigma (8-bit). White noise of sigma gives a Laplacian of sigma × √20: its
 * mean magnitude is about 0.8 of that, its 90th percentile about 1.645 of it.
 */
const noiseFloor = (sigma: number | undefined, share: 'mean' | 'p90' = 'p90') =>
  (finite(sigma) && sigma > 0 ? (share === 'mean' ? 0.8 : 1.645) * Math.sqrt(20) * sigma : 0);

/** The 90th percentile of |Laplacian| inside a box (fractions), minus the noise floor. */
export function detailInBox(lap: Float32Array, width: number, height: number, box: { x: number; y: number; w: number; h: number }, sigma?: number): number {
  const x0 = clamp(Math.floor(box.x * width), 1, width - 2), x1 = clamp(Math.ceil((box.x + box.w) * width), x0 + 1, width - 1);
  const y0 = clamp(Math.floor(box.y * height), 1, height - 2), y1 = clamp(Math.ceil((box.y + box.h) * height), y0 + 1, height - 1);
  const histogram = new Uint32Array(256);
  let n = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) { histogram[Math.min(255, Math.round(lap[y * width + x]))] += 1; n += 1; }
  if (!n) return 0;
  let seen = 0, p90 = 0;
  for (let v = 0; v < 256; v += 1) { seen += histogram[v]; if (seen >= 0.9 * n) { p90 = v; break; } }
  return Math.max(0, p90 - noiseFloor(sigma));
}

export const detailLevel = (detail: number): DetailLevel => (detail >= DETAIL_HIGH ? 'high' : detail >= DETAIL_MEDIUM ? 'medium' : 'low');

/** A grid of the evidence: per cell, a value from a per-pixel measure. */
function cellGrid(width: number, height: number, value: (x0: number, y0: number, x1: number, y1: number) => number) {
  const w = Math.min(GRID_EDGE, width), h = Math.max(1, Math.round(w * height / width));
  const cells = new Float32Array(w * h);
  for (let gy = 0; gy < h; gy += 1) for (let gx = 0; gx < w; gx += 1) {
    cells[gy * w + gx] = value(Math.floor(gx * width / w), Math.floor(gy * height / h), Math.floor((gx + 1) * width / w), Math.floor((gy + 1) * height / h));
  }
  return { w, h, cells };
}

// ------------------------------------------------------------------ Focus

function focusCheck(input: PhotoChecksInput): PhotoCheck {
  const notes: CheckLine[] = [];
  const burst = input.burst;
  if (burst && burst.size > 1 && burst.sharpnessRank === 0) notes.push({ key: 'checkFocusSharpestInBurst', values: { size: burst.size } });
  const subject = trusted(input.subject);
  const proxy = validProxy(input.proxy) ? input.proxy : null;
  let evidence: EvidenceGrid | null = null;
  let lap: Float32Array | null = null;
  if (proxy) {
    lap = laplacian(lumaOf(proxy), proxy.width, proxy.height);
    const floor = noiseFloor(input.measures?.noise, 'mean');
    const grid = cellGrid(proxy.width, proxy.height, (x0, y0, x1, y1) => {
      let sum = 0, n = 0;
      for (let y = Math.max(1, y0); y < Math.min(proxy.height - 1, y1); y += 1) for (let x = Math.max(1, x0); x < Math.min(proxy.width - 1, x1); x += 1) { sum += lap![y * proxy.width + x]; n += 1; }
      return n ? Math.max(0, sum / n - floor) : 0;
    });
    let max = 0;
    for (const v of grid.cells) max = Math.max(max, v);
    const cells = new Uint8Array(grid.cells.length);
    // Only the clearly sharpest cells are marked, and only when anything is sharp at all.
    if (max >= DETAIL_MEDIUM / 2) grid.cells.forEach((v, i) => { cells[i] = v >= 0.7 * max ? Math.round(255 * v / max) : 0; });
    evidence = { w: grid.w, h: grid.h, cells, style: 'dashed-squares', legendKey: 'checkLegendSharpest' };
  }
  if (!subject) {
    return { id: 'focus', status: 'unknown', line: { key: 'checkFocusNotMeasured' }, notes: [...notes, { key: 'checkFocusNoSubject' }], evidence };
  }
  let level: DetailLevel | null = null;
  if (proxy && lap) level = detailLevel(detailInBox(lap, proxy.width, proxy.height, subject, input.measures?.noise));
  else if (finite(input.measures?.focusSharpness)) {
    const s = input.measures!.focusSharpness as number;
    level = s >= SHARPNESS_HIGH ? 'high' : s >= SHARPNESS_MEDIUM ? 'medium' : 'low';
  }
  if (!level) return { id: 'focus', status: 'unknown', line: { key: 'checkFocusNotMeasured' }, notes, evidence };
  const key = level === 'high' ? 'checkFocusDetailHigh' : level === 'medium' ? 'checkFocusDetailMedium' : 'checkFocusDetailLow';
  return { id: 'focus', status: level === 'low' ? 'look' : 'ok', line: { key }, notes, evidence };
}

// ------------------------------------------------------------------ Light

function lightCheck(input: PhotoChecksInput): PhotoCheck {
  const proxy = validProxy(input.proxy) ? input.proxy : null;
  const subject = trusted(input.subject);
  const notes: CheckLine[] = [];
  let highlights: number | null = null, shadows: number | null = null, subjectClip: number | null = null, subjectLuma: number | null = null;
  let evidence: EvidenceGrid | null = null;
  if (proxy) {
    const { data, width, height } = proxy;
    const white = new Uint8Array(width * height);
    let hi = 0, lo = 0, inSubject = 0, subjectClipped = 0, subjectSum = 0;
    const sx0 = subject ? subject.x * width : 0, sx1 = subject ? (subject.x + subject.w) * width : 0;
    const sy0 = subject ? subject.y * height : 0, sy1 = subject ? (subject.y + subject.h) * height : 0;
    for (let p = 0, i = 0; p < white.length; p += 1, i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const clipped = r >= 254 || g >= 254 || b >= 254;
      if (clipped) { hi += 1; white[p] = 1; }
      if (r <= 1 && g <= 1 && b <= 1) lo += 1;
      if (subject) {
        const x = p % width, y = (p - x) / width;
        if (x >= sx0 && x < sx1 && y >= sy0 && y < sy1) {
          inSubject += 1; subjectSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
          if (clipped) subjectClipped += 1;
        }
      }
    }
    highlights = hi / white.length; shadows = lo / white.length;
    if (subject && inSubject) { subjectClip = subjectClipped / inSubject; subjectLuma = subjectSum / inSubject / 255; }
    if (hi) {
      const grid = cellGrid(width, height, (x0, y0, x1, y1) => {
        let n = 0, c = 0;
        for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) { n += 1; c += white[y * width + x]; }
        return n ? c / n : 0;
      });
      evidence = { w: grid.w, h: grid.h, cells: Uint8Array.from(grid.cells, (v) => (v > 0 ? Math.max(32, Math.round(255 * v)) : 0)), style: 'hatched', legendKey: 'checkLegendClipped' };
    }
  } else {
    if (finite(input.measures?.clippedHighlights)) highlights = input.measures!.clippedHighlights!;
    if (finite(input.measures?.clippedShadows)) shadows = input.measures!.clippedShadows!;
  }
  // The picture on screen can hide clipping: a highlight shoulder lays a blown area down to a flat grey just under
  // white. The clip measure (screen OR working stage) counts it, so "nothing clipped" is never said over it.
  if (input.sky && finite(input.sky.ofFrame.looksWhite)) highlights = Math.max(highlights ?? 0, input.sky.ofFrame.looksWhite);

  const sky = input.sky;
  if (sky && sky.scope !== 'frame' && sky.shares.looksWhite >= SKY_LOOK) {
    const key = sky.scope === 'sky' ? 'checkLightSkyClipped' : 'checkLightSkyClippedApprox';
    if (sky.shares.blown > 0) notes.push({ key: 'checkLightBlownInCamera', values: { share: shareWords(sky.shares.blown) } });
    return { id: 'light', status: 'look', line: { key, values: { share: shareWords(sky.shares.looksWhite) } }, notes, evidence, action: 'skyFix' };
  }
  if (highlights === null && shadows === null) return { id: 'light', status: 'unknown', line: { key: 'checkLightNotMeasured' }, notes, evidence };
  const advice = proxy ? explainLight({ proxy, subject, highlights, shadows, subjectClip }, { highlight: HIGHLIGHT_LOOK, subjectClip: SUBJECT_CLIP_LOOK, shadow: SHADOW_LOOK }) : null;
  const withAdvice = (check: PhotoCheck): PhotoCheck => (advice && check.status === 'look' ? { ...check, advice } : check);
  if (subjectClip !== null && subjectClip >= SUBJECT_CLIP_LOOK) {
    return withAdvice({ id: 'light', status: 'look', line: { key: 'checkLightSubjectClipped', values: { share: shareWords(subjectClip) } }, notes, evidence });
  }
  if (highlights !== null && highlights >= HIGHLIGHT_LOOK) {
    return withAdvice({ id: 'light', status: 'look', line: { key: 'checkLightHighlightsClipped', values: { share: shareWords(highlights) } }, notes, evidence });
  }
  if (shadows !== null && shadows >= SHADOW_LOOK) {
    return withAdvice({ id: 'light', status: 'look', line: { key: 'checkLightShadowsClipped', values: { share: shareWords(shadows) } }, notes, evidence });
  }
  if (subjectLuma !== null && subjectLuma < 0.15) {
    return withAdvice({ id: 'light', status: 'look', line: { key: 'checkLightSubjectDark' }, notes, evidence });
  }
  if (highlights !== null && highlights > 0) notes.push({ key: 'checkLightHighlightsSmall', values: { share: shareWords(highlights) } });
  return { id: 'light', status: 'ok', line: { key: subject ? 'checkLightOkSubject' : 'checkLightOk' }, notes, evidence };
}

// ------------------------------------------------------------------ Colour

function colourCheck(input: PhotoChecksInput): PhotoCheck {
  const proxy = validProxy(input.proxy) ? input.proxy : null;
  if (!proxy) return { id: 'colour', status: 'unknown', line: { key: 'checkColourNotMeasured' }, notes: [], evidence: null };
  const weights = input.subjectWeights && input.subjectWeights.length === proxy.width * proxy.height ? input.subjectWeights : undefined;
  const report = checkColour({ after: proxy, subject: weights, blackAndWhite: input.blackAndWhite });
  const find = <T extends ColourFinding['id']>(id: T) => report.findings.find((f): f is Extract<ColourFinding, { id: T }> => f.id === id);
  const notes: CheckLine[] = [];
  const palette = report.palette;
  const alike = find('redGreenAlike');
  if (alike) notes.push({ key: 'checkColourRedGreenAlike', values: { first: alike.families[0], second: alike.families[1] } });
  if (report.monochrome && !input.blackAndWhite) notes.push({ key: 'checkColourMuted' });
  const clipped = find('clippedColour');
  if (clipped) {
    return { id: 'colour', status: 'look', line: { key: 'checkColourClipped', values: { share: shareWords(clipped.share), colours: clipped.families.join(', ') } }, notes, palette, evidence: null };
  }
  const cast = find('cast');
  if (cast && cast.amount === 'clear' && cast.status !== 'natural' && cast.status !== 'left') {
    return { id: 'colour', status: 'look', line: { key: 'checkColourCast', values: { direction: cast.direction } }, notes, palette, evidence: null };
  }
  if (cast && cast.amount === 'slight') notes.unshift({ key: 'checkColourSlightCast', values: { direction: cast.direction } });
  return { id: 'colour', status: 'ok', line: { key: 'checkColourNatural' }, notes: notes.slice(0, 2), palette, evidence: null };
}

/** The three checks, always in the order Focus, Light, Colour. */
export function photoChecks(input: PhotoChecksInput): [PhotoCheck, PhotoCheck, PhotoCheck] {
  return [focusCheck(input), lightCheck(input), colourCheck(input)];
}

/** The icon and word for a status. Never colour alone. */
export const CHECK_STATUS_MARK: Readonly<Record<CheckStatus, { icon: string; wordKey: string }>> = {
  ok: { icon: '✓', wordKey: 'checkStatusOk' },
  look: { icon: '!', wordKey: 'checkStatusLook' },
  unknown: { icon: '?', wordKey: 'checkStatusUnknown' },
};

/**
 * British English drafts for every key above, for the integrator to add to src/i18n/areas/v3 (edit.ts). {share},
 * {size}, {direction}, {colours}, {first} and {second} are filled by the caller. Hedged on purpose; never "eye".
 */
export const PHOTO_CHECK_WORDS_EN: Readonly<Record<string, string>> = {
  checkStatusOk: 'Good',
  checkStatusLook: 'Have a look',
  checkStatusUnknown: 'Not measured',
  checkFocusDetailHigh: 'Detail on subject: high',
  checkFocusDetailMedium: 'Detail on subject: medium',
  checkFocusDetailLow: 'Detail on subject: low',
  checkFocusNotMeasured: 'Detail on subject: not measured',
  checkFocusNoSubject: 'Not sure where the subject is, so its detail was not measured.',
  checkFocusSharpestInBurst: 'Sharpest in its burst of {size}',
  checkLegendSharpest: 'Dashed squares: the sharpest areas',
  checkLegendClipped: 'Hatched: clipped to white',
  checkLightNotMeasured: 'Light: not measured',
  checkLightOk: 'Nothing clipped that we could measure',
  checkLightOkSubject: 'Well exposed, nothing clipped on the subject',
  checkLightHighlightsSmall: 'Highlights: {share} clipped',
  checkLightHighlightsClipped: 'Highlights: {share} clipped',
  checkLightShadowsClipped: 'Shadows: {share} clipped to black',
  checkLightSubjectClipped: 'Subject: {share} clipped to white',
  checkLightSubjectDark: 'The subject looks dark',
  checkLightSkyClipped: 'Sky clipped: {share} looks white',
  checkLightSkyClippedApprox: 'Sky clipped (approximate sky): {share} looks white',
  checkLightBlownInCamera: '{share} has no detail left to bring back',
  checkColourNotMeasured: 'Colour: not measured',
  checkColourNatural: 'Colour looks natural (no cast measured)',
  checkColourSlightCast: 'A slight {direction} lean in the greys',
  checkColourCast: 'A {direction} cast in the greys',
  checkColourClipped: 'Strong colours lost detail: {share} ({colours})',
  checkColourRedGreenAlike: '{first} and {second} may look alike to some viewers',
  checkColourMuted: 'Very little colour',
};
