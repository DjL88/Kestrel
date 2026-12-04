/**
 * InFlight V3: suggestion tiers and "Edit my best N" with variety. No model; it only orders and chooses.
 *
 *  - Tiers are suggestions, never a rejection: 'review' means a person should look.
 *  - Picks: photos the person rejected are never picked. Photos the person kept or starred come first (higher rating
 *    first, then score), and are never traded for variety. Then the rest, best first, spread across bursts (one frame
 *    per burst before a second from any burst) and across scenes (in proportion to their size), via `varietyPick`.
 */
import { pickWithVariety, type VarietyCandidate } from './varietyPick';

export type ShootTier = 'best' | 'good' | 'review';
export interface PickItem {
  id: string; order: number; score: number; decision: 'keep' | 'reject' | null; rating: number; groupId: string; groupRank: number; scene: number; takenAt?: number;
  /**
   * The subject models found nothing in this frame but found the subject in another frame of its scene (cullGrouping.ts
   * GroupPlace.subjectElsewhere: the bird left the branch). Such a frame comes after every frame with a subject of the
   * same standing, whatever its score, so it is never a burst's Pick while a frame with the bird is there. Never dropped.
   */
  subjectElsewhere?: boolean;
  /**
   * X9 genre modes (shootGenre.ts genreRankScore): the number a chosen genre ranks by in place of `score`, after the
   * person's standing and the subject-elsewhere rule. Absent on Auto, so Auto ranks exactly as before.
   */
  genreScore?: number;
}

/** Score at or above which the best frame of its group is suggested as 'best'. */
export const BEST_SCORE = 72;
/** Score at or above which a frame is 'good'. */
export const GOOD_SCORE = 50;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * 'Best' goes to at most about this share of a shoot (the top of each burst, among the shoot's highest scores). A burst
 * is one moment of a run (about 2-3 s, cullGrouping.ts), so a shoot has many tops; a little over a fifth keeps Best a
 * short list while each good moment has a fair chance (on the owner's shoots, 15 % left most favourites as Good).
 */
export const BEST_SHARE = 0.22;
/** ... but a small shoot may still have this many. */
export const BEST_MIN = 3;

/**
 * The score a burst's top frame needs to be 'best' in this shoot. `topScores` are the scores of each burst's top
 * frame; `shootSize` is how many photos the shoot has. At most about BEST_SHARE of the shoot (at least BEST_MIN) is
 * 'best': the cut is the score of that many-th best burst top, by rank, so equal scores are never split. Scores near
 * the top are close together on a sharp shoot (most camera-sharpened frames score 85-99), so a fixed threshold alone
 * made a third of a shoot 'best'. Never below BEST_SCORE.
 */
export function bestScoreCut(topScores: readonly number[], shootSize: number = topScores.length): number {
  const sorted = topScores.filter(finite).sort((a, b) => b - a);
  if (!sorted.length) return BEST_SCORE;
  const size = finite(shootSize) ? Math.max(sorted.length, shootSize) : sorted.length;
  const allowed = Math.max(BEST_MIN, Math.ceil(size * BEST_SHARE));
  return Math.max(BEST_SCORE, sorted[Math.min(sorted.length, allowed) - 1]);
}

/**
 * The suggestion tier: 'best' only for the top frame of its burst, scoring at least `bestCut` (bestScoreCut of the
 * shoot; BEST_SCORE when not given); a strong frame that is not 'best' is 'good'. Never a rejection.
 *
 * `subjectElsewhere` (cullGrouping.ts): the subject models found nothing in this frame but found the subject in another
 * frame of its scene (the bird left the branch). However sharp, such a frame is 'review' ("To look at"): a person looks,
 * nothing is set aside.
 */
export function tierFor(score: number, groupRank: number, bestCut: number = BEST_SCORE, subjectElsewhere = false): ShootTier {
  if (!finite(score) || subjectElsewhere) return 'review';
  const top = !finite(groupRank) || groupRank <= 0;
  if (score >= Math.max(BEST_SCORE, finite(bestCut) ? bestCut : BEST_SCORE) && top) return 'best';
  if (score >= GOOD_SCORE) return 'good';
  return 'review';
}

/** How many to pick by default: everything in a shoot of 20 or fewer, else about a tenth, between 20 and 50. */
export function suggestedPickCount(total: number): number {
  const n = finite(total) ? Math.max(0, Math.floor(total)) : 0;
  if (n <= 20) return n;
  return Math.min(n, Math.max(20, Math.min(50, Math.round(n / 10))));
}

interface Candidate extends VarietyCandidate { item: PickItem; standing: number; scene: number; score: number; empty: number }

/** Kept or starred by the person. */
const personChose = (item: PickItem) => item.decision === 'keep' || (finite(item.rating) && item.rating > 0);

/**
 * Choose up to `request.count` photos. Returns ids best first (the person's own choices first) and a summary:
 * `of` is the whole shoot, `scenes` and `bursts` how many distinct scenes and groups the picks come from, and
 * `personFirst` how many picks were kept or starred by the person.
 */
export function choosePicks(items: readonly PickItem[], request: { count: number; spreadBursts: boolean; spreadScenes: boolean }):
  { ids: string[]; summary: { picked: number; of: number; scenes: number; bursts: number; personFirst: number } } {
  const seen = new Set<string>();
  const candidates: Candidate[] = [];
  for (const item of items) {
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    if (item.decision === 'reject') continue;
    const rating = finite(item.rating) ? Math.max(0, Math.min(5, Math.round(item.rating))) : 0;
    // Standing: 5 stars .. 1 star = 6 .. 2, kept without stars = 1, not chosen = 0. Higher is always taken first.
    const standing = rating > 0 ? rating + 1 : item.decision === 'keep' ? 1 : 0;
    candidates.push({
      id: item.id,
      sequenceIndex: finite(item.order) ? item.order : 0,
      burstGroupId: request.spreadBursts ? item.groupId || null : null,
      exif: finite(item.takenAt) ? { capturedAtMs: item.takenAt } : undefined,
      item,
      standing,
      scene: request.spreadScenes && finite(item.scene) ? item.scene : 0,
      score: finite(item.genreScore) ? item.genreScore : finite(item.score) ? item.score : -Infinity,
      empty: item.subjectElsewhere ? 1 : 0,
    });
  }
  // The person's standing first; then a frame with no subject (the subject elsewhere in its scene) after the frames with
  // one, before the score: a still, sharp bare branch scores higher than the bird that just left it (owner, 1 Dec 2026).
  const ranked = candidates.slice().sort((a, b) => b.standing - a.standing || a.empty - b.empty || b.score - a.score
    || (finite(a.item.groupRank) ? a.item.groupRank : 0) - (finite(b.item.groupRank) ? b.item.groupRank : 0)
    || a.sequenceIndex - b.sequenceIndex || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const wanted = finite(request.count) ? Math.max(0, Math.floor(request.count)) : 0;
  const chosen = pickWithVariety(ranked, wanted, (c) => c.standing, (c) => c.scene);

  const ids = chosen.map((c) => c.id);
  const scenes = new Set(chosen.map((c) => c.item.scene));
  const bursts = new Set(chosen.map((c) => c.item.groupId || c.id));
  return {
    ids,
    summary: {
      picked: ids.length,
      of: seen.size,
      scenes: scenes.size,
      bursts: bursts.size,
      personFirst: chosen.filter((c) => personChose(c.item)).length,
    },
  };
}
