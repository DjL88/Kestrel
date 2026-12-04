/**
 * Cull-first (X2, owner 4 Dec 2026): while culling, the photo on screen and the next frames in viewing order are
 * measured before the rest of the import, so stepping through a burst never waits on frames far away. Pure.
 */

/** Frames ahead of the photo on screen that are measured first. */
export const CULL_AHEAD = 20;
/** Frames behind it, for stepping back. */
export const CULL_BEHIND = 2;

/** The photo on screen, then the next `ahead` in viewing order, then `behind` before it (nearest first). */
export function cullAheadIds(shown: readonly string[], selected: string | null, ahead = CULL_AHEAD, behind = CULL_BEHIND): string[] {
  const at = selected ? shown.indexOf(selected) : -1;
  const start = at < 0 ? 0 : at;
  const out = shown.slice(start, start + 1 + Math.max(0, ahead));
  for (let i = start - 1; i >= 0 && i >= start - Math.max(0, behind); i -= 1) out.push(shown[i]);
  return out;
}

/** `queue` reordered so the wanted ids come first, in wanted order; the rest keep their order. Stable, never drops. */
export function frontLoad<T>(queue: readonly T[], idOf: (item: T) => string, wanted: readonly string[]): T[] {
  const rank = new Map<string, number>();
  wanted.forEach((id, i) => { if (!rank.has(id)) rank.set(id, i); });
  const first = queue.filter((item) => rank.has(idOf(item))).sort((a, b) => rank.get(idOf(a))! - rank.get(idOf(b))!);
  return [...first, ...queue.filter((item) => !rank.has(idOf(item)))];
}
