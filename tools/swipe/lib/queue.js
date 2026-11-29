// Order of cards for a batch of n photos, with about 5 percent silently re-shown later to measure consistency.
import { mulberry32 } from './rng.js';

export function planOrder(n, { rand = mulberry32(1), rate = 0.05, minGap = 8, maxGap = 25 } = {}) {
  const entries = Array.from({ length: n }, (_, index) => ({ index, reshow: false }));
  const count = n < 10 ? 0 : Math.max(1, Math.round(n * rate));
  const pool = Array.from({ length: n }, (_, i) => i);
  const sources = [];
  while (sources.length < count && pool.length) sources.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  // Insert from the latest source to the earliest so earlier positions are not disturbed.
  sources.sort((a, b) => b - a);
  for (const src of sources) {
    const at = entries.findIndex((e) => e.index === src && !e.reshow);
    const gap = minGap + Math.floor(rand() * (maxGap - minGap + 1));
    entries.splice(Math.min(entries.length, at + gap), 0, { index: src, reshow: true });
  }
  return entries;
}
