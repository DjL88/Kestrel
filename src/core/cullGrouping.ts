/**
 * InFlight V3: bursts, near-duplicates and scenes, from capture time, a difference hash and a mean colour. No model.
 *
 *  - Run: frames consecutive in time (gap <= 1.5 s), ended by a clear change of colour. With no capture time:
 *    consecutive in order, ended as soon as the picture changes (difference hash distance > 18 from the run's latest
 *    frames). A photo with no time is walked at the time of the photo before it in order.
 *  - Burst (a sub-burst, one moment of a run; this is the group): a timed run is cut into moments so each has its own
 *    top frame. A moment ends after about 2-3 s of shooting (EXIF times are whole seconds), or when the picture has
 *    moved on from its first frames: the colour drifted (the camera panned to a new background), the textured part of
 *    the picture changed (a difference hash that ignores plain sky, whose bits flip at random), or the subject moved
 *    across the frame. Frames of one second keep file order.
 *  - Near-duplicate: a frame that is all but the same picture (distance <= 6) as one of a group joins that group even
 *    across a small pause (<= 10 s), e.g. the same perched bird shot again a few seconds later; never a moment of its own
 *    run (those stay in order).
 *  - Scene: a new one starts when the pause between groups is a minute or more, or the mean OKLab colour of one group
 *    differs clearly (deltaE > 0.12) from the group before it.
 *  - Two camera bodies (V1's rule, from src/core/burstIdentity.ts): frames from two different known bodies are never one
 *    burst or near-duplicate group, even when their shutters interleave within milliseconds. A frame continues the
 *    latest burst from its own body. A missing camera tag never splits a burst (it is unknown, not different).
 *  - Rank inside a group: the person's own choice first (starred, then kept), rejected last (V1's rule: a burst the
 *    person has already chosen from needs no other suggestion), then by detail on the subject in the camera's larger
 *    preview when measured (cullDetail.ts; frames within 5 % of the best are tied), then by score in whole points, ties
 *    by order.
 *  - Subject seen: when the subject models ran and found nothing in a frame ('no'), that frame ranks below every frame
 *    of its burst with a subject (or not yet known), before detail: a still, sharp branch after the bird has flown
 *    measures more fine detail than the bird itself, and was named Best (owner, 1 Dec 2026, kingfishers). When another
 *    frame of its scene has a subject, the empty frame is marked `subjectElsewhere`: never Best (shootPicks.ts tierFor
 *    caps it to "To look at"), never rejected or hidden. Unknown (models off, not finished, refused) counts as present,
 *    so with no models the order is exactly as before.
 *
 * Deterministic: the same items always give the same groups.
 */
import { dhashDistance, maskedHashDistance } from './cullSignals';
import { isMovingKind, isStillKind, type SubjectKind } from './subjectKinds';

export interface GroupInput {
  id: string; order: number; takenAt?: number; dhash: string; meanLab: [number, number, number]; score: number;
  /** Optional: the camera body (make and model, or serial), when the file says. */
  camera?: string;
  /** Optional: the person's own decision and stars, so their choice holds its burst's first place. */
  decision?: 'keep' | 'reject' | null;
  rating?: number;
  /** Optional: fine detail from the camera's larger preview (cullDetail.ts), compared only within one burst. */
  detail?: number;
  /** Optional: which bits of `dhash` are textured (cullSignals.ts `dhashMask`), for the sky-robust picture comparison. */
  dhashMask?: string;
  /** Optional: where the subject is (centre of the focus window, fractions of the frame), when the camera says. */
  subjectAt?: [number, number];
  /**
   * Optional: did the subject models find a subject in this frame (v3/engine/found.ts subjectSeenFrom)? 'yes' a detector
   * box at the camera's focus box, 'no' the boxes model ran and found nothing (the focus box alone is not a subject),
   * 'unknown' otherwise (a box only away from the focus box may be the background, so it is never 'yes').
   */
  subjectSeen?: SubjectSeen;
  /**
   * Optional: what kind of subject the models named (subjectKinds.ts). Among similar frames of a scene where a moving
   * subject (a bird, an animal) was found, a frame named only as a still background kind (plant, scene, sky ...) is a
   * missed shot, the bird gone from the branch, and is treated as empty (owner, 4 Dec 2026: 100 kingfisher frames gave
   * bare branches as "plants" for variety). A plant shot in its own scene is untouched, so mixed shoots still work.
   */
  subjectKind?: SubjectKind | null;
}
export type SubjectSeen = 'yes' | 'no' | 'unknown';
export interface GroupPlace {
  groupId: string; groupRank: number; groupSize: number; scene: number;
  /** How many frames of the burst are equally sharp at the top (within 5 %), when more than one: "several equally sharp". */
  tiedTop?: number;
  /** The run of continuous shooting this burst is a moment of: the groupId of the run's first burst (its own id when alone). */
  sequenceId: string;
  /**
   * The same order measured only (subject detail in its tie bands, then score, then order), without the person's stars,
   * keeps or rejects. 0 is the measured best of the group: the tier's Best follows this, never a choice (V3 section 9).
   */
  measuredRank: number;
  /**
   * True when the models found no subject in this frame but found one in another frame of its scene (the bird flew off
   * the branch): it is never Best, and its tile says "No subject found". Absent otherwise (always absent with no models).
   */
  subjectElsewhere?: true;
}

export const BURST_GAP_MS = 1500;
export const BURST_SPLIT_DISTANCE = 18;
export const NEAR_DUPLICATE_DISTANCE = 6;
export const NEAR_DUPLICATE_GAP_MS = 10_000;
export const SCENE_GAP_MS = 60_000;
export const SCENE_COLOUR_DELTA = 0.12;
/**
 * Sub-bursts: one run of continuous shooting is split into moments, each with its own top frame, so a 20-second run of a
 * bird flying past is not one burst with one "best". A sub-burst ends when it has run this long from its first frame
 * (EXIF times are whole seconds: frames stamped in at most three consecutive seconds, about 2 to 3 s of shooting) ...
 */
export const SUB_BURST_SPAN_MS = 2000;
/** ... or the mean colour has drifted this far (OKLab) from its first frames (the camera panned to a new background) ... */
export const SUB_BURST_DRIFT = 0.06;
/** ... or the textured part of the picture differs this much (maskedHashDistance, 0..64) from every one of its first frames ... */
export const SUB_BURST_PICTURE = 30;
/** ... or the subject (the focus window's centre) has moved this far across the frame (fraction of the frame's width or height). */
export const SUB_BURST_MOVE = 0.3;
/** The first frames of a sub-burst that later frames are compared with. */
const SUB_BURST_ANCHOR = 3;
/** Frames whose fine detail is within this share of the burst's sharpest count as equally sharp (a tie, not a rank). */
export const DETAIL_TIE = 0.05;

/** How many of a burst's latest frames a new frame is compared with (one odd frame, a wing across, does not split). */
const BURST_LOOKBACK = 3;
/** How many recent groups a near-duplicate may join, and how many frames of each it is compared with. */
const DUPLICATE_GROUPS = 4;
const DUPLICATE_FRAMES = 6;
/** How many recent groups a frame looks back through for the latest burst from its own camera body. */
const BODY_LOOKBACK = 4;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** `run`: the run of continuous shooting the group belongs to (its sub-bursts share it). */
interface Group { members: GroupInput[]; firstAt: number | null; lastAt: number | null; camera: string | null; run: number }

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

/** Has this frame moved on from the sub-burst's first frames: too long, a new background, a new picture, the subject moved? */
function subBurstEnds(group: Group, item: GroupInput, at: number): boolean {
  if (group.firstAt !== null && at - group.firstAt > SUB_BURST_SPAN_MS) return true;
  const anchor = group.members.slice(0, SUB_BURST_ANCHOR);
  if (labDelta(item.meanLab, meanLabOf(anchor)) > SUB_BURST_DRIFT) return true;
  if (typeof item.dhashMask === 'string' && anchor.every((m) => typeof m.dhashMask === 'string')) {
    const distance = Math.min(...anchor.map((m) => maskedHashDistance(m.dhash, m.dhashMask!, item.dhash, item.dhashMask!)));
    if (distance > SUB_BURST_PICTURE) return true;
  }
  const where = item.subjectAt;
  if (where && finite(where[0]) && finite(where[1])) {
    const placed = anchor.filter((m) => m.subjectAt && finite(m.subjectAt[0]) && finite(m.subjectAt[1]));
    if (placed.length && placed.every((m) => Math.max(Math.abs(m.subjectAt![0] - where[0]), Math.abs(m.subjectAt![1] - where[1])) > SUB_BURST_MOVE)) return true;
  }
  return false;
}

const scoreOf = (item: GroupInput) => (finite(item.score) ? item.score : -Infinity);
/** 1 when the models found no subject in the frame, else 0 (seen or unknown: unknown counts as present). */
const emptyOf = (item: GroupInput) => (item.subjectSeen === 'no' ? 1 : 0);
/** A frame with a moving subject found at the focus point. */
const movingHere = (item: GroupInput) => item.subjectSeen === 'yes' && isMovingKind(item.subjectKind ?? null);
/** Empty, or named only as a still background kind in a scene where a moving subject was found. */
const emptyIn = (item: GroupInput, movingScene: boolean) => (emptyOf(item) || (movingScene && !movingHere(item) && isStillKind(item.subjectKind ?? null)) ? 1 : 0);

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
  let runs = 0;
  for (const item of sequence) {
    const at = finite(item.takenAt) ? item.takenAt : null;
    const camera = cameraOf(item);
    // The latest group from this frame's own body (the latest group of all when the body is unknown).
    let current: Group | undefined;
    for (let g = groups.length - 1; g >= Math.max(0, groups.length - BODY_LOOKBACK); g -= 1) {
      if (sameBody(groups[g], camera)) { current = groups[g]; break; }
    }
    let target: Group | null = null;
    // The run this frame continues (null: it starts a new one). A sub-burst of the same run is never rejoined as a
    // near-duplicate below: the moments of one run stay in order.
    let run: number | null = null;

    if (current) {
      const last = current.members[current.members.length - 1];
      const lastAt = finite(last.takenAt) ? last.takenAt : null;
      // Both timed: a short gap. Otherwise: next in order is consecutive.
      const consecutive = at !== null && lastAt !== null ? Math.abs(at - lastAt) <= BURST_GAP_MS : true;
      if (consecutive) {
        run = current.run;
        const recent = current.members.slice(-BURST_LOOKBACK);
        const distance = Math.min(...recent.map((m) => dhashDistance(m.dhash, item.dhash)));
        if (at !== null && lastAt !== null) {
          // A timed sequence (frames at most 1.5 s apart) is one run of shooting: it ends on a clear change of colour.
          // Within it, a new moment (sub-burst) starts when the moment has moved on (subBurstEnds). The plain difference
          // hash never splits it: over plain sky its bits flip at random, and it split real bursts into single frames
          // that were each called "best"; only its textured bits are compared.
          const colourJump = labDelta(item.meanLab, meanLabOf(recent)) > SCENE_COLOUR_DELTA;
          if (colourJump) run = null;
          else if (!subBurstEnds(current, item, at)) target = current;
        } else if (distance <= BURST_SPLIT_DISTANCE) target = current;
        else run = null;
      }
    }

    if (!target) {
      // A near-duplicate joins a recent group, the closest one when more than one qualifies.
      let bestDistance = NEAR_DUPLICATE_DISTANCE + 1;
      for (let g = groups.length - 1; g >= Math.max(0, groups.length - DUPLICATE_GROUPS); g -= 1) {
        const group = groups[g];
        if (!sameBody(group, camera) || group.run === run) continue;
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
      groups.push({ members: [item], firstAt: at, lastAt: at, camera, run: run ?? (runs += 1) });
    }
  }

  // Scenes, walking groups in the order they started.
  const places = new Map<string, GroupPlace>();
  let scene = 0;
  let previous: Group | null = null;
  let previousLab: [number, number, number] | null = null;
  const runFirst = new Map<number, string>();
  const sceneOf = new Map<Group, number>();
  const sceneHasSubject = new Set<number>();
  const sceneHasMoving = new Set<number>();
  for (const group of groups) {
    const lab = meanLabOf(group.members);
    if (previous && previousLab) {
      const paused = group.firstAt !== null && previous.lastAt !== null && group.firstAt - previous.lastAt >= SCENE_GAP_MS;
      if (paused || labDelta(lab, previousLab) > SCENE_COLOUR_DELTA) scene += 1;
    }
    previous = group;
    previousLab = lab;
    sceneOf.set(group, scene);
    if (group.members.some((m) => m.subjectSeen === 'yes')) sceneHasSubject.add(scene);
    if (group.members.some(movingHere)) sceneHasMoving.add(scene);
  }
  for (const group of groups) {
    const scene = sceneOf.get(group)!;

    const groupId = group.members.slice().sort((a, b) => a.order - b.order)[0].id;
    if (!runFirst.has(group.run)) runFirst.set(group.run, groupId);
    // Detail on the subject first (cullDetail.ts: measured on the camera's larger preview, where frames of one burst
    // really differ; background clutter, a subject cut by the edge or too small count against it), in bands of 5 % of
    // the best so noise never decides; then the score in whole points (a tenth of a point is noise too); then order.
    // A frame the models found empty comes after every frame with a subject (or not yet known), before detail: the
    // sharpest frame of a burst can be the bare branch once the bird has gone. The 5 % bands are measured among the
    // frames with a subject, so an empty frame's detail never sets the bar for them.
    const movingScene = sceneHasMoving.has(scene);
    const empty = (m: GroupInput) => emptyIn(m, movingScene);
    const withSubject = group.members.filter((m) => !empty(m));
    const contenders = withSubject.length ? withSubject : group.members;
    const sharpest = Math.max(0, ...contenders.map((m) => (finite(m.detail) ? m.detail : 0)));
    const detailBand = (m: GroupInput) => (sharpest > 0 && finite(m.detail) ? Math.floor(Math.max(0, 1 - m.detail / sharpest) / DETAIL_TIE) : 0);
    const measuredOrder = (a: GroupInput, b: GroupInput) => empty(a) - empty(b) || detailBand(a) - detailBand(b)
      || Math.floor(scoreOf(b)) - Math.floor(scoreOf(a)) || a.order - b.order;
    const ranked = group.members.slice().sort((a, b) => standingOf(b) - standingOf(a) || measuredOrder(a, b));
    const measuredRank = new Map(group.members.slice().sort(measuredOrder).map((member, rank) => [member.id, rank]));
    const tied = sharpest > 0 ? contenders.filter((m) => finite(m.detail) && detailBand(m) === 0).length : 0;
    const subjectHere = sceneHasSubject.has(scene);
    ranked.forEach((member, rank) => places.set(member.id, {
      groupId, groupRank: rank, groupSize: ranked.length, scene, sequenceId: runFirst.get(group.run)!, measuredRank: measuredRank.get(member.id)!, ...(tied > 1 ? { tiedTop: tied } : {}),
      ...(subjectHere && empty(member) ? { subjectElsewhere: true as const } : {}),
    }));
  }
  return places;
}

/**
 * The optional burst inputs a stored measures object carries (cullSignals.ts extras: `subjectDetail`, `dhashMask`,
 * `focusWindow`), checked, for the app (engine.ts) and the calibration kit alike. Anything missing or malformed is left
 * out, so measures stored before these existed still group (by time, colour and the plain hash).
 */
export function burstExtras(m: { subjectDetail?: unknown; dhashMask?: unknown; focusWindow?: unknown }): Pick<GroupInput, 'detail' | 'dhashMask' | 'subjectAt'> {
  const out: Pick<GroupInput, 'detail' | 'dhashMask' | 'subjectAt'> = {};
  if (finite(m.subjectDetail)) out.detail = m.subjectDetail;
  if (typeof m.dhashMask === 'string' && /^[0-9a-f]{16}$/i.test(m.dhashMask)) out.dhashMask = m.dhashMask;
  const box = m.focusWindow as { x?: unknown; y?: unknown; w?: unknown; h?: unknown } | null | undefined;
  if (box && finite(box.x) && finite(box.y) && finite(box.w) && finite(box.h)) out.subjectAt = [box.x + box.w / 2, box.y + box.h / 2];
  return out;
}
