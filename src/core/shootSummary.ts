/**
 * InFlight V3: the calm one-line shoot summary shown after import. Pure maths, no model, no prose.
 *
 * From the shoot's photos it returns numbers plus `v3` i18n keys with their values; the UI words them. It says:
 *  - how many photos, how many are suggested best (`tierFor` from shootPicks, unless a tier is given), and how many are
 *    held for the person to look at (suggested 'review', not decided) — never rejected for them;
 *  - the parts of the day: capture times split where the pause is `PART_GAP_MS` or longer, each with its time range.
 *    Photos without a capture time are counted, never placed; with no capture times the parts are unknown;
 *  - the best light: the `LIGHT_WINDOW_MS` window whose photos are best exposed with least clipping (from the
 *    classical `CullMeasures`), only when enough photos are measured and the window clearly beats the rest; its warmth
 *    only from measured colour temperatures. Otherwise unknown, with the reason as a key;
 *  - subject words only when the caller measured them classically (e.g. pixel style tags), never from a model; omitted
 *    when there are none;
 *  - the camera bodies and lenses, from EXIF, most used first.
 *
 * Groups and scenes come from `groupShoot` (cullGrouping) when the caller has not already placed the photos. A burst is
 * a group of two or more frames; a lone frame is not a burst. Scenes are unknown (null) when any photo could not be
 * placed (no placement and no `dhash`/`meanLab` to compute one), or when caller-given and computed placements are
 * mixed, because the two numberings cannot be matched and one real scene could be counted twice.
 */
import { groupShoot, type GroupInput, type GroupPlace } from './cullGrouping';

/** Where a photo sits in the shoot: the part of `GroupPlace` the summary uses. */
export type Placement = Pick<GroupPlace, 'groupId' | 'groupRank' | 'groupSize' | 'scene'>;
import type { CullMeasures } from './cullSignals';
import { tierFor, type ShootTier } from './shootPicks';

export interface SummaryPhoto {
  id: string;
  order: number;
  /** `scoreCull` score, 0..100. */
  score?: number;
  /** Already-computed tier; otherwise `tierFor(score, groupRank)`. */
  tier?: ShootTier;
  decision?: 'keep' | 'reject' | null;
  rating?: number;
  /** Placement from `groupShoot`, when the caller already has it (only where it sits; the summary reads nothing else). */
  group?: Placement;
  /** Capture instant, ms since epoch (UTC). */
  takenAt?: number;
  measures?: Pick<CullMeasures, 'exposure' | 'clippedHighlights'> & Partial<Pick<CullMeasures, 'dhash' | 'meanLab'>>;
  /** Measured or EXIF-recorded white balance in kelvin, when known. */
  colourTempK?: number;
  /** Camera label (e.g. from `formatCameraLabel`) and lens model, from EXIF. */
  camera?: string;
  lens?: string;
  /** Subject words measured classically (pixel/EXIF rules). Model labels must not be passed here. */
  classicalSubjectWords?: readonly string[];
}

export interface TimeRange { startMs: number; endMs: number; photos: number }

export type LightUnknownReason = 'summaryLightNoTimes' | 'summaryLightTooFewMeasured' | 'summaryLightEven';

export interface ShootSummary {
  total: number;
  best: number;
  heldForYou: number;
  kept: number;
  rejectedByYou: number;
  /** Groups of two or more frames among the placed photos. Unplaced photos are never counted as bursts. */
  bursts: number;
  /** Distinct scenes; null (unknown) when any photo is unplaced or placements come from both the caller and groupShoot. */
  scenes: number | null;
  /** Photos with no placement (none given, and too few measures to compute one). */
  unplaced: number;
  /** null when no photo has a capture time. */
  parts: TimeRange[] | null;
  untimed: number;
  bestLight: { startMs: number; endMs: number; photos: number; warmth: 'warm' | 'neutral' | 'cool' | null } | null;
  bestLightUnknown: LightUnknownReason | null;
  /** Omitted (undefined) unless classically measured words exist. */
  subjects?: { word: string; count: number }[];
  cameras: { label: string; count: number }[];
  lenses: { label: string; count: number }[];
  /** What to show, in order: i18n key plus values. Unknown items are left out, never guessed. */
  lines: { key: string; values: Record<string, number | string> }[];
}

/** A pause this long or longer starts a new part of the day. */
export const PART_GAP_MS = 20 * 60_000;
/** Width of the best-light window. */
export const LIGHT_WINDOW_MS = 30 * 60_000;
/** Fewest measured, timed photos before a best-light window is offered, and fewest inside one window. */
export const MIN_LIGHT_PHOTOS = 6;
export const MIN_WINDOW_PHOTOS = 3;
/** The best window must beat the best non-overlapping window by this much exposure quality (0..1). */
export const LIGHT_MARGIN = 0.05;
export const MAX_SUBJECT_WORDS = 3;
const WARM_BELOW_K = 4500;
const COOL_ABOVE_K = 6500;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const label = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function tally(values: readonly string[]): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].map(([l, count]) => ({ label: l, count })).sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1));
}

function placements(photos: readonly SummaryPhoto[]): { places: Map<string, Placement>; mixed: boolean } {
  const given = new Map<string, Placement>();
  for (const p of photos) if (p.group) given.set(p.id, p.group);
  if (given.size === photos.length) return { places: given, mixed: false };
  const callerPlaced = given.size;
  const inputs: GroupInput[] = [];
  for (const p of photos) {
    if (given.has(p.id) || !p.measures || typeof p.measures.dhash !== 'string' || !Array.isArray(p.measures.meanLab)) continue;
    inputs.push({ id: p.id, order: p.order, takenAt: finite(p.takenAt) ? p.takenAt : undefined, dhash: p.measures.dhash,
      meanLab: p.measures.meanLab, score: finite(p.score) ? p.score : 0, camera: label(p.camera) || undefined,
      decision: p.decision ?? null, rating: p.rating });
  }
  const computed = inputs.length ? groupShoot(inputs) : new Map<string, GroupPlace>();
  // Prefixed so computed group ids never collide with caller-given ones, and scene numbers are kept apart the same way.
  // The two numberings cannot be matched, so the summary reports scenes as unknown when both sources are present.
  for (const [id, place] of computed) given.set(id, { ...place, groupId: `auto:${place.groupId}`, scene: place.scene + 1e6 });
  return { places: given, mixed: callerPlaced > 0 && computed.size > 0 };
}

function partsOfDay(times: number[]): TimeRange[] {
  const sorted = times.slice().sort((a, b) => a - b);
  const parts: TimeRange[] = [];
  for (const t of sorted) {
    const last = parts[parts.length - 1];
    if (last && t - last.endMs < PART_GAP_MS) { last.endMs = t; last.photos += 1; }
    else parts.push({ startMs: t, endMs: t, photos: 1 });
  }
  return parts;
}

const quality = (m: NonNullable<SummaryPhoto['measures']>) =>
  Math.max(0, Math.min(1, m.exposure)) - 2 * Math.max(0, Math.min(1, finite(m.clippedHighlights) ? m.clippedHighlights : 0));

function bestLight(photos: readonly SummaryPhoto[]): Pick<ShootSummary, 'bestLight' | 'bestLightUnknown'> {
  const timed = photos.filter((p) => finite(p.takenAt));
  if (!timed.length) return { bestLight: null, bestLightUnknown: 'summaryLightNoTimes' };
  const measured = timed.filter((p) => p.measures && finite(p.measures.exposure))
    .map((p) => ({ t: p.takenAt as number, q: quality(p.measures!), k: finite(p.colourTempK) && p.colourTempK > 0 ? p.colourTempK : null }))
    .sort((a, b) => a.t - b.t);
  if (measured.length < MIN_LIGHT_PHOTOS) return { bestLight: null, bestLightUnknown: 'summaryLightTooFewMeasured' };

  // Every window starts at a photo; keep those with enough photos.
  const windows: { start: number; end: number; mean: number; members: typeof measured }[] = [];
  let j = 0;
  for (let i = 0; i < measured.length; i += 1) {
    if (j < i) j = i;
    while (j + 1 < measured.length && measured[j + 1].t - measured[i].t <= LIGHT_WINDOW_MS) j += 1;
    const members = measured.slice(i, j + 1);
    if (members.length < MIN_WINDOW_PHOTOS) continue;
    windows.push({ start: measured[i].t, end: measured[j].t, mean: members.reduce((s, m) => s + m.q, 0) / members.length, members });
  }
  if (!windows.length) return { bestLight: null, bestLightUnknown: 'summaryLightTooFewMeasured' };
  const best = windows.reduce((a, b) => (b.mean > a.mean + 1e-12 ? b : a));
  // Must clearly beat the best window that does not overlap it, when there is one; a single even spell says nothing.
  const rivals = windows.filter((w) => w.end < best.start || w.start > best.end);
  const rival = rivals.length ? Math.max(...rivals.map((w) => w.mean)) : null;
  if (rival === null || best.mean - rival < LIGHT_MARGIN) return { bestLight: null, bestLightUnknown: 'summaryLightEven' };

  const temps = best.members.map((m) => m.k).filter((k): k is number => k !== null).sort((a, b) => a - b);
  let warmth: 'warm' | 'neutral' | 'cool' | null = null;
  if (temps.length * 2 >= best.members.length) {
    const median = temps[Math.floor(temps.length / 2)];
    warmth = median < WARM_BELOW_K ? 'warm' : median > COOL_ABOVE_K ? 'cool' : 'neutral';
  }
  return { bestLight: { startMs: best.start, endMs: best.end, photos: best.members.length, warmth }, bestLightUnknown: null };
}

/** Summarise a shoot. Deterministic; duplicate ids count once; never throws on odd input. */
export function summariseShoot(input: readonly SummaryPhoto[]): ShootSummary {
  const seen = new Set<string>();
  const photos = (input ?? []).filter((p) => p && typeof p.id === 'string' && !seen.has(p.id) && !!seen.add(p.id));
  const { places, mixed } = placements(photos);

  let best = 0, held = 0, kept = 0, rejected = 0;
  const bursts = new Set<string>(), scenes = new Set<number>();
  let unplaced = 0;
  for (const p of photos) {
    const place = places.get(p.id);
    if (!place) unplaced += 1;
    else {
      if (finite(place.groupSize) && place.groupSize >= 2) bursts.add(place.groupId);
      scenes.add(place.scene);
    }
    if (p.decision === 'reject') { rejected += 1; continue; }
    if (p.decision === 'keep') kept += 1;
    const tier = p.tier ?? (finite(p.score) ? tierFor(p.score, place ? place.groupRank : 0) : 'review');
    if (tier === 'best') best += 1;
    else if (tier === 'review' && p.decision !== 'keep' && !(finite(p.rating) && p.rating > 0)) held += 1;
  }

  const times = photos.map((p) => p.takenAt).filter(finite);
  const parts = times.length ? partsOfDay(times) : null;
  const light = bestLight(photos);

  const words = photos.flatMap((p) => (Array.isArray(p.classicalSubjectWords) ? p.classicalSubjectWords.map(label) : []));
  const subjectTally = tally(words).slice(0, MAX_SUBJECT_WORDS).map(({ label: word, count }) => ({ word, count }));
  const cameras = tally(photos.map((p) => label(p.camera)));
  const lenses = tally(photos.map((p) => label(p.lens)));

  const lines: ShootSummary['lines'] = [{ key: 'summaryTotal', values: { count: photos.length } }];
  if (photos.length) {
    lines.push({ key: 'summaryBest', values: { count: best } });
    lines.push({ key: 'summaryHeldForYou', values: { count: held } });
    if (parts) lines.push({ key: 'summaryParts', values: { count: parts.length, startMs: parts[0].startMs, endMs: parts[parts.length - 1].endMs } });
    if (light.bestLight) {
      lines.push({ key: light.bestLight.warmth ? 'summaryBestLightWarmth' : 'summaryBestLight',
        values: { startMs: light.bestLight.startMs, endMs: light.bestLight.endMs, ...(light.bestLight.warmth ? { warmth: light.bestLight.warmth } : {}) } });
    }
    if (subjectTally.length) lines.push({ key: 'summarySubjects', values: Object.fromEntries(subjectTally.map((s, i) => [`word${i + 1}`, s.word])) });
    if (cameras.length) lines.push({ key: cameras.length > 1 ? 'summaryCameras' : 'summaryCamera', values: { camera: cameras[0].label, count: cameras.length } });
    if (lenses.length) lines.push({ key: lenses.length > 1 ? 'summaryLenses' : 'summaryLens', values: { lens: lenses[0].label, count: lenses.length } });
  }

  return {
    total: photos.length,
    best,
    heldForYou: held,
    kept,
    rejectedByYou: rejected,
    bursts: bursts.size,
    scenes: unplaced > 0 || mixed ? null : scenes.size,
    unplaced,
    parts,
    untimed: photos.length - times.length,
    ...light,
    ...(subjectTally.length ? { subjects: subjectTally } : {}),
    cameras,
    lenses,
    lines,
  };
}
