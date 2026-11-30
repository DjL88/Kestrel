/**
 * InFlight V3: bursts, near-duplicates and scenes, from capture time, a difference hash and a mean colour. No model.
 *
 *  - Burst (a sequence): frames consecutive in time (gap <= 1.5 s), split only on a clear change of colour, or, once
 *    a sequence runs past 20 s, where the picture changes. With no capture time: consecutive in order, split as soon as
 *    the picture changes (difference hash distance > 18 from the burst's latest frames). A photo with no time is walked
 *    at the time of the photo before it in order.
 *  - Near-duplicate: a frame that is all but the same picture (distance <= 6) as one of a group joins that group even
 *    across a small pause (<= 10 s), e.g. the same perched bird shot again a few seconds later.
 *  - Scene: a new one starts when the pause between groups is a minute or more, or the mean OKLab colour of one group
 *    differs clearly (deltaE > 0.12) from the group before it.
 *  - Two camera bodies (V1's rule, from src/core/burstIdentity.ts): frames from two different known bodies are never one
 *    burst or near-duplicate group, even when their shutters interleave within milliseconds. A frame continues the
 *    latest burst from its own body. A missing camera tag never splits a burst (it is unknown, not different).
 *  - Rank inside a group: the person's own choice first (starred, then kept), rejected last (V1's rule: a burst the
 *    person has already chosen from needs no other suggestion), then by fine detail on the camera's larger preview when
 *    measured (frames within 3 % of the sharpest are tied), then by score, ties by order.
 *
 * Deterministic: the same items always give the same groups.
 */
import { dhashDistance } from './cullSignals';

export interface GroupInput {
  id: string; order: number; takenAt?: number; dhash: string; meanLab: [number, number, number]; score: number;
  /** Optional: the camera body (make and model, or serial), when the file says. */
  camera?: string;
  /** Optional: the person's own decision and stars, so their choice holds its burst's first place. */
  decision?: 'keep' | 'reject' | null;
  rating?: number;
  /** Optional: fine detail from the camera's larger preview (cullDetail.ts), compared only within one burst. */
  detail?: number;
}
export interface GroupPlace {
  groupId: string; groupRank: number; groupSize: number; scene: number;
  /** How many frames of the burst are equally sharp at the top (within 3 %), when more than one: "several equally sharp". */
  tiedTop?: number;
}

export const BURST_GAP_MS = 1500;
export const BURST_SPLIT_DISTANCE = 18;
export const NEAR_DUPLICATE_DISTANCE = 6;
export const NEAR_DUPLICATE_GAP_MS = 10_000;
export const SCENE_GAP_MS = 60_000;
export const SCENE_COLOUR_DELTA = 0.12;
/** A timed sequence longer than this also splits where the picture changes (difference hash), so one is never minutes. */
export const SEQUENCE_SPAN_MS = 20_000;
/** Frames whose fine detail is within this share of the burst's sharpest count as equally sharp (a tie, not a rank). */
export const DETAIL_TIE = 0.03;

/** How many of a burst's latest frames a new frame is compared with (one odd frame, a wing across, does not split). */
const BURST_LOOKBACK = 3;
/** How many recent groups a near-duplicate may join, and how many frames of each it is compared with. */
const DUPLICATE_GROUPS = 4;
const DUPLICATE_FRAMES = 6;
/** How many recent groups a frame looks back through for the latest burst from its own camera body. */
const BODY_LOOKBACK = 4;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

interface Group { members: GroupInput[]; firstAt: number | null; lastAt: number | null; camera: string | null }

const cameraOf = (item: GroupInput): string | null => {
  const camera = typeof item.camera === 'string' ? item.camera.trim() : '';
  return camera ? camera : null;
};
/** Unknown on either side is compatible; two known, different bodies are not. */
const sameBody = (group: Group, camera: string | null) => camera === null || group.camera === null || group.camera === camera;

/** The person's standing for ranking inside a group: stars, then kept, then undecided, rejected last. */
function standingOf(item: GroupInput): number {
  if (item.decision === 'reject') return -1;
  const rating = finite(item.rating) ? Math.max(0, Math.min(5, Math.round(item.rating))) : 0;
  return rating > 0 ? rating + 1 : item.decision === 'keep' ? 1 : 0;
}

function labDelta(a: readonly number[], b: readonly number[]): number {
  const d0 = (a[0] ?? 0) - (b[0] ?? 0), d1 = (a[1] ?? 0) - (b[1] ?? 0), d2 = (a[2] ?? 0) - (b[2] ?? 0);
  const d = Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2);
  return Number.isFinite(d) ? d : 0;
}

function meanLabOf(members: readonly GroupInput[]): [number, number, number] {
  const sum: [number, number, number] = [0, 0, 0];
  let count = 0;
  for (const m of members) {
    const lab = m.meanLab;
    if (!lab || !finite(lab[0]) || !finite(lab[1]) || !finite(lab[2])) continue;
    sum[0] += lab[0]; sum[1] += lab[1]; sum[2] += lab[2]; count += 1;
  }
  return count ? [sum[0] / count, sum[1] / count, sum[2] / count] : [0, 0, 0];
}

const scoreOf = (item: GroupInput) => (finite(item.score) ? item.score : -Infinity);

/** Place every photo in a group and a scene. Keys are the input ids; a repeated id is placed once (its first entry). */
export function groupShoot(items: readonly GroupInput[]): Map<string, GroupPlace> {
  const seen = new Set<string>();
  const unique: GroupInput[] = [];
  for (const item of items) if (item && !seen.has(item.id)) { seen.add(item.id); unique.push(item); }

  // Walk in capture order. A photo with no time (a file whose EXIF could not be read) takes the time of the photo
  // before it in the order given, for walking only: one untimed file no longer sends the whole shoot back to file order.
  const byOrder = unique.slice().sort((a, b) => a.order - b.order);
  const walkAt = new Map<GroupInput, number>();
  let lastKnown = -Infinity;
  for (const item of byOrder) {
    if (finite(item.takenAt)) lastKnown = item.takenAt;
    walkAt.set(item, lastKnown);
  }
  const sequence = byOrder.slice().sort((a, b) => (walkAt.get(a)! - walkAt.get(b)! || 0) || a.order - b.order);

  const groups: Group[] = [];
  for (const item of sequence) {
    const at = finite(item.takenAt) ? item.takenAt : null;
    const camera = cameraOf(item);
    // The latest group from this frame's own body (the latest group of all when the body is unknown).
    let current: Group | undefined;
    for (let g = groups.length - 1; g >= Math.max(0, groups.length - BODY_LOOKBACK); g -= 1) {
      if (sameBody(groups[g], camera)) { current = groups[g]; break; }
    }
    let target: Group | null = null;

    if (current) {
      const last = current.members[current.members.length - 1];
      const lastAt = finite(last.takenAt) ? last.takenAt : null;
      // Both timed: a short gap. Otherwise: next in order is consecutive.
      const consecutive = at !== null && lastAt !== null ? Math.abs(at - lastAt) <= BURST_GAP_MS : true;
      if (consecutive) {
        const recent = current.members.slice(-BURST_LOOKBACK);
        const distance = Math.min(...recent.map((m) => dhashDistance(m.dhash, item.dhash)));
        if (at !== null && lastAt !== null) {
          // A timed sequence (frames at most 1.5 s apart) is one run of shooting: it ends on a clear change of colour,
          // and a long one also where the picture changes. The difference hash alone does not split it: over plain sky
          // its bits flip at random, and it split real bursts into single frames that were each called "best".
          const colourJump = labDelta(item.meanLab, meanLabOf(recent)) > SCENE_COLOUR_DELTA;
          const long = current.firstAt !== null && at - current.firstAt > SEQUENCE_SPAN_MS && distance > BURST_SPLIT_DISTANCE;
          if (!colourJump && !long) target = current;
        } else if (distance <= BURST_SPLIT_DISTANCE) target = current;
      }
    }

    if (!target) {
      // A near-duplicate joins a recent group, the closest one when more than one qualifies.
      let bestDistance = NEAR_DUPLICATE_DISTANCE + 1;
      for (let g = groups.length - 1; g >= Math.max(0, groups.length - DUPLICATE_GROUPS); g -= 1) {
        const group = groups[g];
        if (!sameBody(group, camera)) continue;
        // With times, only across a small pause; without, only among the last few groups in order.
        if (at !== null && group.lastAt !== null && Math.abs(at - group.lastAt) > NEAR_DUPLICATE_GAP_MS) continue;
        for (const m of group.members.slice(-DUPLICATE_FRAMES)) {
          const d = dhashDistance(m.dhash, item.dhash);
          if (d < bestDistance) { bestDistance = d; target = group; }
        }
      }
    }

    if (target) {
      target.members.push(item);
      if (target.camera === null) target.camera = camera;
      if (at !== null) {
        target.lastAt = target.lastAt === null ? at : Math.max(target.lastAt, at);
        target.firstAt = target.firstAt === null ? at : Math.min(target.firstAt, at);
      }
    } else {
      groups.push({ members: [item], firstAt: at, lastAt: at, camera });
    }
  }

  // Scenes, walking groups in the order they started.
  const places = new Map<string, GroupPlace>();
  let scene = 0;
  let previous: Group | null = null;
  let previousLab: [number, number, number] | null = null;
  for (const group of groups) {
    const lab = meanLabOf(group.members);
    if (previous && previousLab) {
      const paused = group.firstAt !== null && previous.lastAt !== null && group.firstAt - previous.lastAt >= SCENE_GAP_MS;
      if (paused || labDelta(lab, previousLab) > SCENE_COLOUR_DELTA) scene += 1;
    }
    previous = group;
    previousLab = lab;

    const groupId = group.members.slice().sort((a, b) => a.order - b.order)[0].id;
    // Fine detail first (measured on the camera's larger preview, where frames of one burst really differ), in bands
    // of 3 % of the sharpest so noise never decides; then the score; then order.
    const sharpest = Math.max(0, ...group.members.map((m) => (finite(m.detail) ? m.detail : 0)));
    const detailBand = (m: GroupInput) => (sharpest > 0 && finite(m.detail) ? Math.floor(Math.max(0, 1 - m.detail / sharpest) / DETAIL_TIE) : 0);
    const ranked = group.members.slice().sort((a, b) => standingOf(b) - standingOf(a) || detailBand(a) - detailBand(b)
      || scoreOf(b) - scoreOf(a) || a.order - b.order);
    const tied = sharpest > 0 ? group.members.filter((m) => finite(m.detail) && detailBand(m) === 0).length : 0;
    ranked.forEach((member, rank) => places.set(member.id, {
      groupId, groupRank: rank, groupSize: ranked.length, scene, ...(tied > 1 ? { tiedTop: tied } : {}),
    }));
  }
  return places;
}
