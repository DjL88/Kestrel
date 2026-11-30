/**
 * Pure rules behind Edit's More tools of package P6b (the point curve, the colour mixer, spot heal and "Copy to similar").
 * No DOM and no engine: the tool components in `tools/` call these and make one engine call per release.
 */
import { MIXER_BANDS, NEUTRAL_MIXER, curveLut, validCurve, validMixer, type ColourMixer, type CurvePoint } from '../../core/curveMixer';
import { DEFAULT_HEAL_RADIUS, MAX_HEAL_RADIUS, MIN_HEAL_RADIUS, clampHealSpot, type HealSource, type HealSpot } from '../../core/heal';
import type { V3Photo } from '../contract';

// ---------------------------------------------------------------- point curve

/** V3 keeps the curve simple: at most 8 points (the core allows 16). */
export const V3_CURVE_POINTS = 8;
/** Inputs of neighbouring points stay at least this far apart, so the curve always stays valid. */
export const CURVE_GAP = 0.02;
export const CURVE_STEP = 0.01;
export const CURVE_STEP_BIG = 0.05;

export const STRAIGHT_CURVE = (): CurvePoint[] => [[0, 0], [1, 1]];

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The recipe's curve when it is usable, else a straight line (a malformed saved curve is never guessed at). */
export function curvePoints(curve: unknown): CurvePoint[] {
  return validCurve(curve) ? curve.map(([x, y]) => [x, y] as CurvePoint) : STRAIGHT_CURVE();
}

export function isStraight(points: readonly CurvePoint[]): boolean {
  return points.every(([x, y]) => Math.abs(x - y) < 1e-6);
}

/** Where the curve passes at input x (the same table the renderers use). */
export function curveAt(points: readonly CurvePoint[], x: number): number {
  const lut = curveLut(points as CurvePoint[]);
  const at = clamp(x, 0, 1) * (lut.length - 1);
  const low = Math.floor(at), high = Math.min(lut.length - 1, low + 1);
  return lut[low] + (lut[high] - lut[low]) * (at - low);
}

/** Add a point at input x, on the curve (or at y when given). Null when full or too close to another point. */
export function addCurvePoint(points: readonly CurvePoint[], x: number, y?: number): { points: CurvePoint[]; index: number } | null {
  if (points.length >= V3_CURVE_POINTS) return null;
  const at = round4(clamp(x, 0, 1));
  if (points.some(([px]) => Math.abs(px - at) < CURVE_GAP)) return null;
  const out = round4(clamp(y ?? curveAt(points, at), 0, 1));
  const next = [...points.map(([px, py]) => [px, py] as CurvePoint), [at, out] as CurvePoint].sort((a, b) => a[0] - b[0]);
  return { points: next, index: next.findIndex(([px]) => px === at) };
}

/** Move point `index` to (x, y), kept inside 0..1 and strictly between its neighbours' inputs. */
export function placeCurvePoint(points: readonly CurvePoint[], index: number, x: number, y: number): CurvePoint[] {
  if (index < 0 || index >= points.length) return points.map(([px, py]) => [px, py] as CurvePoint);
  const low = index === 0 ? 0 : points[index - 1][0] + CURVE_GAP;
  const high = index === points.length - 1 ? 1 : points[index + 1][0] - CURVE_GAP;
  return points.map(([px, py], i) => (i === index ? [round4(clamp(x, low, Math.max(low, high))), round4(clamp(y, 0, 1))] : [px, py]) as CurvePoint);
}

/** A key on a focused point: arrows move it (Shift for bigger steps). Null for any other key. */
export function nudgeCurvePoint(points: readonly CurvePoint[], index: number, key: string, big: boolean): CurvePoint[] | null {
  const step = big ? CURVE_STEP_BIG : CURVE_STEP;
  const point = points[index];
  if (!point) return null;
  const [x, y] = point;
  switch (key) {
    case 'ArrowUp': return placeCurvePoint(points, index, x, y + step);
    case 'ArrowDown': return placeCurvePoint(points, index, x, y - step);
    case 'ArrowLeft': return placeCurvePoint(points, index, x - step, y);
    case 'ArrowRight': return placeCurvePoint(points, index, x + step, y);
    default: return null;
  }
}

/** Remove a point. The two ends always stay (a curve needs two points). */
export function removeCurvePoint(points: readonly CurvePoint[], index: number): CurvePoint[] | null {
  if (index <= 0 || index >= points.length - 1 || points.length <= 2) return null;
  return points.filter((_, i) => i !== index).map(([px, py]) => [px, py] as CurvePoint);
}

/** A gentle S: a little darker shadows and a little brighter highlights. */
export const GENTLE_S = (): CurvePoint[] => [[0, 0], [0.25, 0.21], [0.75, 0.79], [1, 1]];

// ---------------------------------------------------------------- colour mixer

export type MixerChannel = 'hue' | 'saturation' | 'luminance';
export const MIXER_CHANNELS: readonly MixerChannel[] = ['hue', 'saturation', 'luminance'];
/** The mixer stores -2..2 per band; people see -100..+100. */
export const MIXER_SCALE = 50;

export function mixerOf(value: unknown): ColourMixer {
  return validMixer(value) ? { hue: [...value.hue], saturation: [...value.saturation], luminance: [...value.luminance] } : NEUTRAL_MIXER();
}

/** One band's value in a channel, as people see it (-100..100). */
export function mixerValue(mixer: ColourMixer, channel: MixerChannel, band: number): number {
  return Math.round((mixer[channel][band] ?? 0) * MIXER_SCALE);
}

/** The mixer with one band changed (shown value -100..100). */
export function withMixerValue(mixer: ColourMixer, channel: MixerChannel, band: number, shown: number): ColourMixer {
  const next = mixerOf(mixer);
  if (band < 0 || band >= MIXER_BANDS.length || !Number.isFinite(shown)) return next;
  next[channel][band] = round4(clamp(shown, -100, 100) / MIXER_SCALE);
  return next;
}

export function bandChanged(mixer: ColourMixer, band: number): boolean {
  return MIXER_CHANNELS.some((channel) => mixer[channel][band] !== 0);
}

export function resetBand(mixer: ColourMixer, band: number): ColourMixer {
  const next = mixerOf(mixer);
  for (const channel of MIXER_CHANNELS) next[channel][band] = 0;
  return next;
}

// ---------------------------------------------------------------- spot heal

export const HEAL_STEP = 0.005;
export const HEAL_STEP_BIG = 0.05;

/** A fallback source when none could be measured: beside the spot, inside the picture. Marked as not measured. */
export function nearbySource(x: number, y: number, r: number): HealSource {
  const reach = Math.max(r * 3, 0.02);
  const sx = x + reach <= 1 - r ? x + reach : x - reach;
  return { sx: round4(clamp(sx, 0, 1)), sy: round4(clamp(y, 0, 1)), score: Number.POSITIVE_INFINITY };
}

/** A new spot at (x, y) copying from the first source found (or a nearby place when none was measured). */
export function newHealSpot(id: string, x: number, y: number, sources: readonly HealSource[], r = DEFAULT_HEAL_RADIUS): HealSpot {
  const source = sources[0] ?? nearbySource(x, y, r);
  return clampHealSpot({ id, x, y, sx: source.sx, sy: source.sy, r, mode: 'heal' });
}

/** The spot copying from the next source in the list (wrapping round). */
export function withSource(spot: HealSpot, sources: readonly HealSource[], index: number): HealSpot {
  if (!sources.length) return spot;
  const source = sources[((index % sources.length) + sources.length) % sources.length];
  return clampHealSpot({ ...spot, sx: source.sx, sy: source.sy });
}

/** Arrows move a spot and its source together (Shift for bigger steps). Null for any other key. */
export function nudgeHealSpot(spot: HealSpot, key: string, big: boolean): HealSpot | null {
  const step = big ? HEAL_STEP_BIG : HEAL_STEP;
  const delta = key === 'ArrowLeft' ? [-step, 0] : key === 'ArrowRight' ? [step, 0] : key === 'ArrowUp' ? [0, -step] : key === 'ArrowDown' ? [0, step] : null;
  if (!delta) return null;
  return moveHealSpot(spot, spot.x + delta[0], spot.y + delta[1]);
}

/** Put a spot's centre at (x, y), its source keeping the same offset (kept inside the picture). */
export function moveHealSpot(spot: HealSpot, x: number, y: number): HealSpot {
  const nx = clamp(x, 0, 1), ny = clamp(y, 0, 1);
  return clampHealSpot({ ...spot, x: nx, y: ny, sx: clamp(spot.sx + (nx - spot.x), 0, 1), sy: clamp(spot.sy + (ny - spot.y), 0, 1) });
}

export function sizedHealSpot(spot: HealSpot, r: number): HealSpot {
  return clampHealSpot({ ...spot, r: clamp(r, MIN_HEAL_RADIUS, MAX_HEAL_RADIUS) });
}

// ---------------------------------------------------------------- copy to similar photos

export const SIMILAR_WINDOW_MS = 15 * 60 * 1000;

const cameraOf = (photo: V3Photo): string | null => {
  const words = [photo.exif.make, photo.exif.model].filter((word): word is string => typeof word === 'string' && word.trim() !== '');
  return words.length ? words.join(' ').trim().toLowerCase().replace(/\s+/g, ' ') : null;
};
const timeOf = (photo: V3Photo): number | null => (typeof photo.exif.takenAt === 'number' && Number.isFinite(photo.exif.takenAt) ? photo.exif.takenAt : null);

/**
 * Picks taken with the same camera within 15 minutes of this photo. A pick whose camera or time is not known is never
 * guessed to be similar: it is counted in `unknown` and left out. Unreadable photos are never offered.
 */
export function similarPhotos(photos: readonly V3Photo[], source: V3Photo, windowMs = SIMILAR_WINDOW_MS): { matches: V3Photo[]; unknown: number; sourceKnown: boolean } {
  const camera = cameraOf(source), time = timeOf(source);
  const others = photos.filter((photo) => photo.picked && photo.id !== source.id && photo.stage !== 'unreadable' && photo.kind !== 'unsupported');
  if (camera === null || time === null) return { matches: [], unknown: others.length, sourceKnown: false };
  const matches: V3Photo[] = [];
  let unknown = 0;
  for (const photo of others) {
    const theirs = cameraOf(photo), when = timeOf(photo);
    if (theirs === null || when === null) { unknown += 1; continue; }
    if (theirs === camera && Math.abs(when - time) <= windowMs) matches.push(photo);
  }
  matches.sort((a, b) => Math.abs(timeOf(a)! - time) - Math.abs(timeOf(b)! - time));
  return { matches, unknown, sourceKnown: true };
}
