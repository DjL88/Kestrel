/**
 * Glue between Choose and two pure core modules (burstView.test.ts):
 *  - `burstView`: a burst's photos → `compareBurst` (src/core/burstCompare.ts) → the top three frames, each with the
 *    point (fractions of the picture) the engine's focus-crop path cuts its 100% crop round, how that point was found,
 *    and up to three reason keys. The engine cuts the real crop from the camera's full-size preview, so the core is
 *    asked only for the centre (a nominal 100,000 px frame and a 1 px tile, so the centre is never clamped here).
 *  - `shootLine`: the shoot's measured photos → `summariseShoot` (src/core/shootSummary.ts) → the one calm line at the
 *    top of Choose. Unknown items are left out, never shown as 0; "held for you" is left out when nothing is held.
 * Nothing here decides: the person's keeps and stars only rank their own choices first.
 */
import { compareBurst, type BurstComparison, type BurstFrame, type BurstReasonKey, type CropAnchor } from '../../core/burstCompare';
import { summariseShoot, type SummaryPhoto } from '../../core/shootSummary';
import type { V3Photo, V3Point } from '../contract';
import { bestCount } from './filters';

const NOMINAL = 100_000;

export interface BurstTile {
  id: string;
  rank: number;
  centre: V3Point;
  anchor: CropAnchor;
  reasons: BurstReasonKey[];
}

export interface BurstView {
  tiles: BurstTile[];
  verdict: BurstComparison['verdict'];
  notes: BurstComparison['notes'];
  /** Frames in the burst (only up to three are compared). */
  of: number;
}

/** The burst's frames, best first by the engine's own rank. */
export function burstMembers(photos: readonly V3Photo[], groupId: string): V3Photo[] {
  return photos.filter((photo) => photo.groupId === groupId).sort((a, b) => a.groupRank - b.groupRank);
}

/** One photo as a compare frame; null until it is measured. */
export function toBurstFrame(photo: V3Photo, order: number): BurstFrame | null {
  const m = photo.measures;
  if (!m || photo.stage !== 'measured') return null;
  const subject = photo.edit.auto?.subject ?? null;
  return {
    id: photo.id,
    order,
    score: m.score,
    measures: {
      peakSharpness: m.peakSharpness, focusSharpness: m.focusSharpness, exposure: m.exposure, clippedHighlights: m.clippedHighlights,
      clippedShadows: m.clippedShadows, noise: m.noise, separation: m.separation, dhash: m.dhash, meanLab: m.meanLab,
    },
    width: NOMINAL,
    height: NOMINAL,
    subjectBox: subject?.box ?? null,
    subjectConfidence: subject?.confidence,
    focusBox: photo.exif.focusBox ?? null,
    exposureTimeSec: photo.exif.exposureTime,
    decision: photo.decision,
    rating: photo.rating,
  };
}

export function burstView(photos: readonly V3Photo[], groupId: string): BurstView {
  const members = burstMembers(photos, groupId);
  const frames = members.map((photo, i) => toBurstFrame(photo, i)).filter((f): f is BurstFrame => f !== null);
  const result = compareBurst(frames, { w: 1, h: 1 });
  return {
    tiles: result.frames.map((frame) => ({
      id: frame.id,
      rank: frame.rank,
      centre: { x: (frame.crop.x + frame.crop.w / 2) / NOMINAL, y: (frame.crop.y + frame.crop.h / 2) / NOMINAL },
      anchor: frame.anchor,
      reasons: frame.reasons,
    })),
    verdict: result.verdict,
    notes: result.notes,
    of: members.length,
  };
}

export type ShootLineItem =
  | { key: 'ssTotal'; count: number }
  | { key: 'ssBest'; count: number }
  | { key: 'ssHeld'; count: number }
  | { key: 'ssLight'; at: number };

/** The shoot summary line, from the measured photos only (a photo that could not be read is counted elsewhere). */
export function shootLine(photos: readonly V3Photo[]): ShootLineItem[] {
  const input: SummaryPhoto[] = [];
  photos.forEach((photo, order) => {
    if (photo.stage !== 'measured' || !photo.measures) return;
    input.push({
      id: photo.id,
      order,
      score: photo.measures.score,
      tier: photo.tier ?? undefined,
      decision: photo.decision,
      rating: photo.rating,
      group: { groupId: photo.groupId, groupRank: photo.groupRank, groupSize: photo.groupSize, scene: photo.scene },
      takenAt: photo.exif.takenAt,
      measures: { exposure: photo.measures.exposure, clippedHighlights: photo.measures.clippedHighlights },
    });
  });
  if (!input.length) return [];
  const summary = summariseShoot(input);
  // "N best" counts what the tiles and the "Best of bursts" chip show: each photo's measured tier (filters.ts
  // `bestCount`), so a best photo the person set aside still counts (its tile says Best and Set aside). The summary's own
  // count left set-aside photos out, so the header said "0 best" beside a tile marked Best (release walkthrough, 1 Dec).
  const items: ShootLineItem[] = [{ key: 'ssTotal', count: summary.total }, { key: 'ssBest', count: bestCount(photos) }];
  if (summary.heldForYou > 0) items.push({ key: 'ssHeld', count: summary.heldForYou });
  if (summary.bestLight) items.push({ key: 'ssLight', at: summary.bestLight.startMs });
  return items;
}
