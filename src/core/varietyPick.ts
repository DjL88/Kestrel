/**
 * "The best N, with variety across the shoot" (owner, 29 Nov 2026: from 1,000 RAWs, come up with the 20 to 50 best with
 * variety across the shoot). Plain "best N by score" can take all fifty from one burst of one bird. This file only
 * CHOOSES which photos, from a list that is already ranked best first. It never edits or removes anything, and it never
 * moves a photo above one the person rated higher.
 *
 * The rules, in order:
 *  1. The person's own standing comes first and is never traded for variety: every five-star photo is taken before any
 *     four-star one, and so on down (`tierOf`). Variety only decides between photos of equal standing.
 *  2. A burst is one moment. No moment gives a second frame while another moment of that standing has given none.
 *  3. A scene is a run of photos with no long pause in it (`scenesOf`). Every scene with something to offer gets a
 *     place while places last, and the rest are shared out in proportion to how many moments each scene has, so a long
 *     session gets more than a short one and a short one is not left out.
 *  4. Inside a scene the best moments are taken first, and the frame taken from a moment is its best one.
 *
 * The result is returned best first, in the order it was ranked, so a batch still starts with the best photo.
 * Everything is deterministic: the same photos and the same request always give the same pick.
 */

export interface VarietyCandidate {
  id: string;
  sequenceIndex: number;
  /** Frames of one burst share this. Null or absent: the photo is a moment of its own. */
  burstGroupId?: string | null;
  exif?: { capturedAtMs?: number };
}

/** A pause at least this long always starts a new scene. */
export const SCENE_PAUSE_MS = 60_000;
/** A pause this many times the shoot's usual gap between frames starts a new scene (a slow, steady shoot has longer gaps). */
export const SCENE_PAUSE_FACTOR = 6;

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * Which scene each photo belongs to, by ID: a new scene starts after a pause in capture time that is long for this
 * shoot. Photos are walked in capture order (capture time, then sequence). A photo with no capture time stays in the
 * scene of the photo before it in sequence, so missing metadata never invents a scene. With no times at all, the whole
 * shoot is one scene, and then only the burst rule applies.
 */
export function scenesOf(frames: readonly VarietyCandidate[]): Map<string, number> {
  const scene = new Map<string, number>();
  const timed = frames.filter((frame) => finite(frame.exif?.capturedAtMs))
    .slice().sort((a, b) => a.exif!.capturedAtMs! - b.exif!.capturedAtMs! || a.sequenceIndex - b.sequenceIndex);
  const gaps: number[] = [];
  for (let i = 1; i < timed.length; i += 1) gaps.push(timed[i].exif!.capturedAtMs! - timed[i - 1].exif!.capturedAtMs!);
  const sorted = gaps.slice().sort((a, b) => a - b);
  const usual = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0;
  const pause = Math.max(SCENE_PAUSE_MS, usual * SCENE_PAUSE_FACTOR);
  let current = 0;
  timed.forEach((frame, i) => {
    if (i > 0 && gaps[i - 1] >= pause) current += 1;
    scene.set(frame.id, current);
  });
  // Untimed photos join the scene of the nearest timed photo before them in sequence (or the first scene).
  const bySequence = frames.slice().sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  let last = 0;
  for (const frame of bySequence) {
    const known = scene.get(frame.id);
    if (known !== undefined) last = known;
    else scene.set(frame.id, last);
  }
  return scene;
}

/**
 * `count` photos from `ranked` (best first), with variety. `tierOf` gives a photo's standing: a higher number is always
 * taken before a lower one. `sceneOf` gives its scene (from scenesOf over the WHOLE shoot, so a scene does not change
 * with what was asked for). Returns at most `count` photos, best first.
 */
export function pickWithVariety<T extends VarietyCandidate>(
  ranked: readonly T[], count: number, tierOf: (frame: T) => number, sceneOf: (frame: T) => number,
): T[] {
  const wanted = finite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (wanted >= ranked.length) return ranked.slice();
  if (wanted === 0) return [];
  const rank = new Map(ranked.map((frame, index) => [frame.id, index]));
  const taken = new Set<string>();
  const tiers = [...new Set(ranked.map(tierOf))].sort((a, b) => b - a);
  for (const tier of tiers) {
    if (taken.size >= wanted) break;
    const inTier = ranked.filter((frame) => tierOf(frame) === tier);
    // Moments of this tier, each with its frames best first. A moment is known by its burst, else by the photo itself.
    const moments = new Map<string, T[]>();
    for (const frame of inTier) {
      const key = frame.burstGroupId ? `burst:${frame.burstGroupId}` : `photo:${frame.id}`;
      const list = moments.get(key);
      if (list) list.push(frame); else moments.set(key, [frame]);
    }
    // Round by round: each round takes at most one more frame from every moment.
    for (let round = 0; taken.size < wanted; round += 1) {
      const offering = [...moments.values()].filter((frames) => frames.length > round).map((frames) => frames[round]);
      if (!offering.length) break;
      const places = wanted - taken.size;
      if (offering.length <= places) { offering.forEach((frame) => taken.add(frame.id)); continue; }
      // More on offer than places: share the places between scenes, then take each scene's best.
      const byScene = new Map<number, T[]>();
      for (const frame of offering) {
        const key = sceneOf(frame);
        const list = byScene.get(key);
        if (list) list.push(frame); else byScene.set(key, [frame]);
      }
      // Scenes in the order of their best photo, so when there are fewer places than scenes the best scenes get them.
      const scenes = [...byScene.values()].sort((a, b) => rank.get(a[0].id)! - rank.get(b[0].id)!);
      const share = shareOut(scenes.map((frames) => frames.length), places);
      scenes.forEach((frames, i) => frames.slice(0, share[i]).forEach((frame) => taken.add(frame.id)));
    }
  }
  return ranked.filter((frame) => taken.has(frame.id));
}

/**
 * `places` shared between groups of the given sizes, in the order given: one each while places last, then the rest in
 * proportion to size (largest remainder, earlier groups first on a tie), never more than a group holds.
 */
export function shareOut(sizes: readonly number[], places: number): number[] {
  const share = sizes.map(() => 0);
  let left = Math.max(0, Math.floor(places));
  for (let i = 0; i < sizes.length && left > 0; i += 1) if (sizes[i] > 0) { share[i] = 1; left -= 1; }
  while (left > 0) {
    const room = sizes.map((size, i) => size - share[i]);
    const open = room.reduce((sum, value) => sum + Math.max(0, value), 0);
    if (open === 0) break;
    const total = sizes.reduce((sum, size, i) => sum + (room[i] > 0 ? size : 0), 0);
    const exact = sizes.map((size, i) => (room[i] > 0 ? (left * size) / total : 0));
    const whole = exact.map((value, i) => Math.min(room[i], Math.floor(value)));
    let given = whole.reduce((sum, value) => sum + value, 0);
    whole.forEach((value, i) => { share[i] += value; });
    // The places a whole-number share leaves over go to the largest remainders, one each.
    const order = exact.map((value, i) => ({ i, rest: value - Math.floor(value) }))
      .filter(({ i }) => sizes[i] - share[i] > 0).sort((a, b) => b.rest - a.rest || a.i - b.i);
    for (const { i } of order) { if (given >= left) break; share[i] += 1; given += 1; }
    if (given === 0) break;
    left -= given;
  }
  return share;
}
