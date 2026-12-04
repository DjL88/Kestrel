import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shootGrouping, type ShootPhoto } from './shootGroups';
import { choosePicks, type PickItem } from './shootPicks';
import { editRgb16, type Rgb16Image } from './master16';
import { applyPhotoEdit, DEFAULT_EDIT } from './photoEdits';

/**
 * X3 performance budgets (docs/DIFFERENTIATORS-PIPELINE.md). Pure, deterministic core paths over a synthetic
 * 2,000-frame shoot. Budgets are deliberately generous (roughly 10x a laptop measurement) so shared CI runners never
 * flake; they exist to catch an accidental O(n^2) or worse, not to benchmark. Median of 3 runs.
 */
const FRAMES = 2000;

function lcg(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

function shoot(): ShootPhoto[] {
  const rnd = lcg(42);
  const t0 = Date.UTC(2026, 5, 1, 6, 0, 0);
  let t = t0;
  return Array.from({ length: FRAMES }, (_, i) => {
    t += rnd() < 0.01 ? 25 * 60_000 : 300 + Math.floor(rnd() * 4000); // bursts with occasional long pauses
    const base = (i / 200) | 0;
    const lab = [0.5 + (base % 5) * 0.05, (rnd() - 0.5) * 0.04, (rnd() - 0.5) * 0.04] as const;
    return {
      id: `f${i}`, order: i, takenAt: t, meanLab: lab,
      subject: rnd() < 0.8 ? { meanLab: [0.4 + (base % 3) * 0.1, 0.02, -0.01], aspect: 1 + rnd() * 0.5, coverage: 0.1 + rnd() * 0.3 } : null,
      camera: i % 2 ? 'Synthetic A' : 'Synthetic B', lens: 'Synthetic 100-400',
    };
  });
}

function median(fn: () => void): number {
  const times: number[] = [];
  for (let r = 0; r < 3; r += 1) { const s = performance.now(); fn(); times.push(performance.now() - s); }
  return times.sort((a, b) => a - b)[1];
}

const photos = shoot();

for (const [by, budgetMs] of [['parts', 500], ['subjects', 3000], ['camera', 500], ['none', 500]] as const) {
  test(`budget: grouping 2,000 frames by ${by} under ${budgetMs} ms`, () => {
    let groups = 0;
    const ms = median(() => { groups = shootGrouping(photos, by).groups.length; });
    assert.ok(groups >= 1, 'grouping produced groups');
    assert.ok(ms < budgetMs, `took ${ms.toFixed(1)} ms`);
  });
}

test('budget: choosing picks over 2,000 frames under 500 ms', () => {
  const rnd = lcg(7);
  const items: PickItem[] = photos.map((p, i) => ({
    id: p.id, order: i, score: Math.round(rnd() * 100), decision: null, rating: 0,
    groupId: `g${(i / 12) | 0}`, groupRank: i % 12, scene: (i / 60) | 0, takenAt: p.takenAt,
  }));
  let picked = 0;
  const ms = median(() => { picked = choosePicks(items, { count: 120, spreadBursts: true, spreadScenes: true }).ids.length; });
  assert.ok(picked > 0 && picked <= 120);
  assert.ok(ms < 500, `took ${ms.toFixed(1)} ms`);
});

test('budget: preview (8-bit) and master (16-bit) render of a 1 MP synthetic frame', () => {
  const w = 1000, h = 1000;
  const edit = { ...DEFAULT_EDIT, exposure: 0.4, contrast: 0.3, highlights: -0.5, shadows: 0.4, vibrance: 0.3 };
  const eight = new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 7) & 255));
  const previewMs = median(() => applyPhotoEdit(new Uint8ClampedArray(eight), edit));
  const master: Rgb16Image = { width: w, height: h, data: new Uint16Array(w * h * 3).map((_, i) => (i * 7919) & 65535) };
  const masterMs = median(() => editRgb16({ ...master, data: new Uint16Array(master.data) }, edit));
  assert.ok(previewMs < 3000, `preview took ${previewMs.toFixed(1)} ms`);
  assert.ok(masterMs < 6000, `master took ${masterMs.toFixed(1)} ms`);
});
