import { scoreMask, type MaskScores } from './metrics';
import type { MaskEstimator } from './baselines';
import { allScenes, type SyntheticScene } from './synthScenes';

export interface HarnessRow { scene: string; estimator: string; scores: MaskScores }

export function runHarness(estimators: Record<string, MaskEstimator>, scenes: SyntheticScene[] = allScenes()): HarnessRow[] {
  const rows: HarnessRow[] = [];
  for (const scene of scenes) for (const [estimator, run] of Object.entries(estimators)) {
    const alpha = run(scene);
    if (alpha.length !== scene.width * scene.height) throw new Error(`${estimator} returned ${alpha.length} values for ${scene.name}, expected ${scene.width * scene.height}.`);
    rows.push({ scene: scene.name, estimator, scores: scoreMask(alpha, scene.alpha, scene.width, scene.height) });
  }
  return rows;
}

/** Mean of each score over scenes, per estimator. */
export function averageByEstimator(rows: HarnessRow[]): HarnessRow[] {
  const names = [...new Set(rows.map((r) => r.estimator))];
  return names.map((estimator) => {
    const own = rows.filter((r) => r.estimator === estimator);
    const mean = (pick: (s: MaskScores) => number) => own.reduce((sum, r) => sum + pick(r.scores), 0) / own.length;
    return { scene: 'mean', estimator, scores: { fScore: mean((s) => s.fScore), sad: mean((s) => s.sad), bandSad: mean((s) => s.bandSad), leakage: mean((s) => s.leakage), halo: mean((s) => s.halo), coverage: mean((s) => s.coverage) } };
  });
}

export function toMarkdown(rows: HarnessRow[]): string {
  const f = (n: number) => n.toFixed(3);
  const lines = ['| Scene | Mask | F-score ↑ | SAD ↓ | Edge SAD ↓ | Leakage ↓ | Halo ↓ | Coverage ↑ |', '|---|---|---|---|---|---|---|---|'];
  for (const r of [...rows, ...averageByEstimator(rows)]) {
    const s = r.scores;
    lines.push(`| ${r.scene} | ${r.estimator} | ${f(s.fScore)} | ${f(s.sad)} | ${f(s.bandSad)} | ${f(s.leakage)} | ${f(s.halo)} | ${f(s.coverage)} |`);
  }
  return lines.join('\n');
}
