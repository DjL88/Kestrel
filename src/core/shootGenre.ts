/**
 * X9 genre modes: an optional, per-shoot hint (Auto by default) that only changes the ORDER in which already-scored
 * frames are offered for review, and which crop guides are suggested. Pure; no model.
 *
 * Honesty rules:
 *  - Auto is exactly today's behaviour: the ordering score is the frame's own cull score, unchanged.
 *  - A genre never rejects, never changes a decision, confidence, tier or reason, and never adds a claim. It only
 *    re-weights numbers the scan already measured (subject sharpness, subject found or not, overall detail).
 *  - Eye/head sharpness, propeller blur, panning blur and horizon tilt are NOT measured today. They are listed as
 *    `notMeasured` so no label can imply Kestrel checked them; the horizon only appears as a crop guide.
 *  - Mixed shoots stay on Auto: the genre is a whole-shoot choice by the person, never inferred.
 */
import type { StoredCullObservation } from './cullObservationStore';

export type ShootGenre = 'auto' | 'birds' | 'aviation' | 'motorsport';
export const SHOOT_GENRES: readonly ShootGenre[] = ['auto', 'birds', 'aviation', 'motorsport'];

export type CropGuide = 'thirds' | 'leadRoom' | 'horizon';

export interface GenreTuning {
  /** Multiplier on the measured subject sharpness. 1 = as today. */
  subjectSharpness: number;
  /** Points taken off (ordering only) when the detector ran and found no subject: a likely missed shot. */
  missedShot: number;
  /** Points per unit of whole-frame detail; negative favours a clean background (sky, or a panned blur). */
  backgroundDetail: number;
  /** Crop guides suggested for this genre, in order. */
  cropGuides: readonly CropGuide[];
  /** Ideas from the genre that Kestrel does not measure yet, so it never claims them. */
  notMeasured: readonly string[];
}

export const GENRE_TUNING: Readonly<Record<ShootGenre, GenreTuning>> = {
  auto: { subjectSharpness: 1, missedShot: 0, backgroundDetail: 0, cropGuides: ['thirds'], notMeasured: [] },
  birds: { subjectSharpness: 1.3, missedShot: 12, backgroundDetail: -0.05, cropGuides: ['thirds', 'leadRoom'], notMeasured: ['eye or head sharpness'] },
  aviation: { subjectSharpness: 1.1, missedShot: 8, backgroundDetail: -0.1, cropGuides: ['leadRoom', 'horizon', 'thirds'], notMeasured: ['propeller blur', 'horizon level'] },
  motorsport: { subjectSharpness: 1.25, missedShot: 8, backgroundDetail: -0.15, cropGuides: ['leadRoom', 'thirds'], notMeasured: ['panning blur'] },
};

export function isShootGenre(value: unknown): value is ShootGenre {
  return typeof value === 'string' && (SHOOT_GENRES as readonly string[]).includes(value);
}

export interface GenreOrderInput {
  id: string;
  cullScore?: number;
  cullObservation?: StoredCullObservation;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The number used to order a frame for review under a genre. Never shown as a score and never stored. Null for a frame
 * no scan has scored (it stays after every scored frame, as today). Auto returns the cull score unchanged.
 */
export function genreOrderScore(frame: GenreOrderInput, genre: ShootGenre): number | null {
  const obs = frame.cullObservation;
  const subjects = obs && Array.isArray(obs.subjects) ? obs.subjects : null;
  return genreRankScore(frame.cullScore, {
    subjectFound: subjects ? subjects.length > 0 : null,
    subjectSharpness: subjects && subjects.length
      ? Math.max(...subjects.map((s) => (finite(s.sharpness) ? Math.min(Math.max(s.sharpness, 0), 100) : 0))) : null,
    detail: obs?.preview && finite(obs.preview.detail) ? obs.preview.detail : null,
  }, genre);
}

/** What a genre may re-weight: null where the scan did not measure it (then it adds nothing). Sharpness and detail 0..100. */
export interface GenreSignals { subjectFound: boolean | null; subjectSharpness: number | null; detail: number | null }

/** The shared ordering rule. Auto (or an unknown genre) returns the score unchanged; null for an unscored frame. */
export function genreRankScore(cullScore: number | undefined, signals: GenreSignals, genre: ShootGenre): number | null {
  const base = finite(cullScore) && cullScore >= 0 && cullScore <= 100 ? cullScore : null;
  if (base === null) return null;
  if (genre === 'auto' || !isShootGenre(genre)) return base;
  const t = GENRE_TUNING[genre];
  let score = base;
  if (signals.subjectFound === false) score -= t.missedShot;
  else if (signals.subjectFound && finite(signals.subjectSharpness)) score += (t.subjectSharpness - 1) * Math.min(Math.max(signals.subjectSharpness, 0), 100);
  if (finite(signals.detail)) score += t.backgroundDetail * Math.min(Math.max(signals.detail, 0), 100);
  return score;
}

/** The genre of the live shoot running now, in memory only (never saved): the next shoot, or a reload, starts on Auto. */
let currentGenre: ShootGenre = 'auto';
export function setCurrentShootGenre(genre: ShootGenre | undefined): void { currentGenre = isShootGenre(genre) ? genre : 'auto'; }
export function currentShootGenre(): ShootGenre { return currentGenre; }

/** Frames in review order for a genre: highest first, unscored last, ties keep their order. Never drops one. */
export function orderForGenre<T extends GenreOrderInput>(frames: readonly T[], genre: ShootGenre): T[] {
  const keyed = frames.map((frame, index) => ({ frame, index, score: genreOrderScore(frame, genre) }));
  keyed.sort((a, b) => {
    if (a.score === null || b.score === null) return a.score === b.score ? a.index - b.index : a.score === null ? 1 : -1;
    return b.score - a.score || a.index - b.index;
  });
  return keyed.map((k) => k.frame);
}
