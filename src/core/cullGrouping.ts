/**
 * InFlight V3: bursts, near-duplicates and scenes, from capture time, a difference hash and a mean colour. No model.
 *
 *  - Burst: frames consecutive in time (gap <= 1.5 s) or, with no capture time, consecutive in order, split as soon as
 *    the picture changes (difference hash distance > 18 from the burst's latest frames).
 *  - Near-duplicate: a frame that is all but the same picture (distance <= 6) as one of a group joins that group even
 *    across a small pause (<= 10 s), e.g. the same perched bird shot again a few seconds later.
 *  - Scene: a new one starts when the pause between groups is a minute or more, or the mean OKLab colour of one group
 *    differs clearly (deltaE > 0.12) from the group before it.
 *  - Two camera bodies (V1's rule, from src/core/burstIdentity.ts): frames from two different known bodies are never one
 *    burst or near-duplicate group, even when their shutters interleave within milliseconds. A frame continues the
 *    latest burst from its own body. A missing camera tag never splits a burst (it is unknown, not different).
 *  - Rank inside a group: the person's own choice first (starred, then kept), rejected last (V1's rule: a burst the
 *    person has already chosen from needs no other suggestion), then by score (best first), ties by order.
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
}
export interface GroupPlace { groupId: string; groupRank: number; groupSize: number; scene: number }

export const BURST_GAP_MS = 1500;
export const BURST_SPLIT_DISTANCE = 18;
export const NEAR_DUPLICATE_DISTANCE = 6;
export const NEAR_DUPLICATE_GAP_MS = 10_000;
export const SCENE_GAP_MS = 60_000;
export const SCENE_COLOUR_DELTA = 0.12;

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

  // Walk in capture order when every photo has a time; otherwise in the order given (times are then used only where
  // both neighbours have one).
  const allTimed = unique.length > 0 && unique.every((item) => finite(item.takenAt));
  const sequence = unique.slice().sort((a, b) => (allTimed ? a.takenAt! - b.takenAt! : 0) || a.order - b.order);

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
        if (distance <= BURST_SPLIT_DISTANCE) target = current;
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
    const ranked = group.members.slice().sort((a, b) => standingOf(b) - standingOf(a) || scoreOf(b) - scoreOf(a) || a.order - b.order);
    ranked.forEach((member, rank) => places.set(member.id, { groupId, groupRank: rank, groupSize: ranked.length, scene }));
  }
  return places;
}
