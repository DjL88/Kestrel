// What each card shows. Variants are random but bounded, and recorded exactly so they can be reproduced.
import { makeVariants, ORIGINAL } from './colour.js';
import { shuffle } from './rng.js';

export const MODES = ['pick', 'judge', 'ab'];

export function planCard(mode, rand) {
  const pool = [ORIGINAL, ...makeVariants(rand, 3)];
  let shown;
  if (mode === 'pick') shown = pool;
  else if (mode === 'judge') shown = [rand() < 0.5 ? ORIGINAL : pool[1 + Math.floor(rand() * 3)]];
  else if (mode === 'ab') shown = shuffle(pool, rand).slice(0, 2);
  else throw new Error(`Unknown mode ${mode}`);
  return { mode, variants: shuffle(shown, rand).map((v) => ({ key: v.key, params: { ...v.params } })) };
}

// A silent re-show: the same variants, positions shuffled again.
export function reshufflePlan(plan, rand) {
  return { mode: plan.mode, variants: shuffle(plan.variants, rand).map((v) => ({ key: v.key, params: { ...v.params } })) };
}
