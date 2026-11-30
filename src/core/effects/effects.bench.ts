/**
 * Timing for the Effects on synthetic pictures (not run by `npm test`):
 *   node --import tsx src/core/effects/effects.bench.ts [--full]
 * Prints milliseconds for a 2048 px preview and, with --full, a 24 MP (6000 × 4000) frame.
 */
import { type EffectImage, type EffectMask, hash2 } from './common';
import { EFFECT_IDS, applyEffect, applyEffectInStrips } from './effects';

function synthetic(w: number, h: number): { image: EffectImage; mask: EffectMask } {
  const data = new Uint16Array(w * h * 3);
  const mask = new Float32Array(w * h);
  const cx = w * 0.55, cy = h * 0.5, r = Math.min(w, h) * 0.18;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = (y * w + x) * 3;
    const v = 0.3 + 0.4 * (x / w) + 0.1 * hash2(x, y, 1);
    data[i] = v * 52000; data[i + 1] = v * 50000; data[i + 2] = v * 60000;
    mask[y * w + x] = Math.max(0, Math.min(1, r - Math.hypot(x - cx, y - cy)));
  }
  return { image: { width: w, height: h, data }, mask: { width: w, height: h, data: mask, confidence: 'high' } };
}

function time(label: string, run: () => unknown) {
  const t = performance.now();
  run();
  console.log(`${label.padEnd(34)} ${(performance.now() - t).toFixed(0).padStart(7)} ms`);
}

const sizes: Array<[string, number, number]> = [['2048 px preview (2048 × 1365)', 2048, 1365]];
if (process.argv.includes('--full')) sizes.push(['24 MP (6000 × 4000)', 6000, 4000]);
for (const [name, w, h] of sizes) {
  console.log(`\n${name}`);
  const { image, mask } = synthetic(w, h);
  for (const id of EFFECT_IDS) time(`  ${id}`, () => applyEffect(id, image, mask, id === 'colourPop' ? {} : undefined));
  time('  colourPop (picked colour)', () => applyEffect('colourPop', image, mask, { mode: 'colour', pick: { x: 0.9, y: 0.5 } }));
  if (w > 4000) time('  miniature in 512-row strips', () => applyEffectInStrips('miniature', image, mask, undefined, 512));
}
