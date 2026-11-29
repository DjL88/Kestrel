// Which cards come first. With model numbers in the manifest the most uncertain cards come first (that is where an answer teaches
// the most), 20 percent of the slots are random picks from everything (so the ordering can never lock itself in), and the
// hold-out cards (never trained on) are spread through the session at random. Pure and seeded, so tests can pin it.
import { shuffle } from './rng.js';

const UNKNOWN = 0.5;
export const CONFIDENT_BELOW = 0.15; // "skip agreed": cards the model is already sure about

export function orderCards(items, { rand, explore = 0.2, skipAgreed = false } = {}) {
  const idx = items.map((_, i) => i);
  const hold = shuffle(idx.filter((i) => items[i].holdout), rand);
  const pool = idx.filter((i) => !items[i].holdout);
  const u = (i) => (items[i].uncertainty ?? UNKNOWN);
  // Ties break at random, so equal numbers do not always show in file order.
  // No model numbers at all: keep the manifest's own order, no exploration needed.
  if (!items.some((it) => typeof it.uncertainty === 'number')) { explore = 0; }
  const ranked = explore === 0 && !items.some((it) => typeof it.uncertainty === 'number') ? pool.slice() : shuffle(pool, rand).sort((a, b) => u(b) - u(a));
  const confident = new Set(skipAgreed ? ranked.filter((i) => u(i) <= CONFIDENT_BELOW) : []);
  const queue = ranked.filter((i) => !confident.has(i));
  const everything = ranked.slice(); // exploration may still pick a confident card: that is how disagreement with it is noticed
  const used = new Set(); const out = [];
  const total = queue.length;
  const takeFront = () => { while (queue.length && used.has(queue[0])) queue.shift(); return queue.length ? queue.shift() : null; };
  while (out.length < total) {
    let pick = null;
    if (rand() < explore) {
      const open = everything.filter((i) => !used.has(i));
      if (open.length) pick = open[Math.floor(rand() * open.length)];
    }
    if (pick === null) pick = takeFront();
    if (pick === null) break;
    used.add(pick); out.push(pick);
  }
  // Hold-out cards: evenly spread, with a random nudge.
  const result = out.slice();
  hold.forEach((h, k) => {
    const at = Math.min(result.length, Math.floor(((k + 0.5 + (rand() - 0.5) * 0.8) / hold.length) * (result.length + 1)));
    result.splice(Math.max(0, at), 0, h);
  });
  return result;
}
