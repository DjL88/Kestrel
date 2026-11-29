import { applyNoiseReduction } from './noiseReduction';
import { estimateNoiseSigma, luminanceStrengthFor } from './noiseEstimate';
import { DEFAULT_EDIT } from './photoEdits';
import { addSensorNoise, makeChart, type LinearImage, noiseFreeReference, toDisplayFloat, toRgba8 } from './denoiseEvalScene';
import { evaluateDenoise, type EvalMetrics } from './denoiseEvalMetrics';

/** A denoiser under test: 8-bit RGBA in, 8-bit RGBA out (never edits its input). `iso` is the shooting ISO, as EXIF would give it. */
export interface EvalDenoiser {
  id: string;
  label: string;
  run(noisy: Uint8ClampedArray, width: number, height: number, context: { iso: number; liftEv: number }): Uint8ClampedArray;
}

/** The denoise InFlight ships today, driven the way the app drives it. */
export const BASELINE_DENOISERS: readonly EvalDenoiser[] = [
  { id: 'none', label: 'No denoise (noisy input)', run: noisy => noisy },
  {
    id: 'current-default', label: 'Current: colour 0.8 + grain from the noise reading',
    run: (noisy, w, h, { iso }) => applyNoiseReduction(noisy, w, h, { ...DEFAULT_EDIT, denoise: 0.8, denoiseLuminance: luminanceStrengthFor(estimateNoiseSigma(noisy, w, h), iso) }),
  },
  { id: 'current-strong', label: 'Current: colour 1.2 + grain 1.2', run: (noisy, w, h) => applyNoiseReduction(noisy, w, h, { ...DEFAULT_EDIT, denoise: 1.2, denoiseLuminance: 1.2 }) },
];

export interface EvalRow { iso: number; liftEv: number; mode: 'rgb' | 'bayer'; denoiser: string; label: string; metrics: EvalMetrics }

/** One capture condition. `liftEv` = the scene was exposed that many stops too dark and brightened afterwards in linear light, as when a dark frame is lifted in the editor. */
export interface EvalScenario { iso: number; liftEv: number }

export interface EvalOptions { scenarios?: readonly EvalScenario[]; bayer?: readonly boolean[]; size?: number; seed?: number; denoisers?: readonly EvalDenoiser[] }

export const EVAL_SCENARIOS: readonly EvalScenario[] = [
  { iso: 800, liftEv: 0 }, { iso: 3200, liftEv: 0 }, { iso: 12800, liftEv: 0 }, { iso: 25600, liftEv: 0 },
  { iso: 3200, liftEv: 2 }, { iso: 12800, liftEv: 2 },
];

/** Runs every denoiser on the same synthetic chart at every ISO. Deterministic: same options, same numbers. */
function liftedNoise(scene: LinearImage, iso: number, liftEv: number, seed: number, bayer: boolean): LinearImage {
  if (!liftEv) return addSensorNoise(scene, { iso, seed, bayer });
  const dim = 2 ** -liftEv, gain = 2 ** liftEv;
  const noisy = addSensorNoise({ ...scene, data: scene.data.map(v => v * dim) }, { iso, seed, bayer });
  return { ...noisy, data: noisy.data.map(v => v * gain) };
}

export function runDenoiseEval(options: EvalOptions = {}): EvalRow[] {
  const { scenarios = EVAL_SCENARIOS, bayer = [false, true], size = 256, seed = 1, denoisers = BASELINE_DENOISERS } = options;
  const chart = makeChart(size);
  const rows: EvalRow[] = [];
  for (const mode of bayer) for (const { iso, liftEv } of scenarios) {
    const noisy = toRgba8(liftedNoise(chart.image, iso, liftEv, seed, mode));
    const reference = toDisplayFloat(noiseFreeReference(chart.image, mode));
    for (const denoiser of denoisers) {
      const out = denoiser.run(noisy, size, size, { iso, liftEv });
      rows.push({ iso, liftEv, mode: mode ? 'bayer' : 'rgb', denoiser: denoiser.id, label: denoiser.label, metrics: evaluateDenoise(noisy, out, reference, size, size, chart.masks) });
    }
  }
  return rows;
}

const fixed = (v: number, d = 2) => v.toFixed(d);

/** Markdown table of the rows, one per run. Labelled as synthetic. */
export function formatEvalTable(rows: readonly EvalRow[]): string {
  const head = '| Mode | ISO | Denoiser | PSNR dB | SSIM | Detail kept | Detail vs clean | Halo | Banding | Chroma blotch | Flat residual | Added texture |\n|---|---|---|---|---|---|---|---|---|---|---|---|';
  const lines = rows.map(r => {
    const m = r.metrics;
    return `| ${r.mode} | ${r.iso}${r.liftEv ? ` (+${r.liftEv} EV lift)` : ''} | ${r.label} | ${fixed(m.psnr)} | ${fixed(m.ssim, 3)} | ${fixed(m.detailKept * 100, 0)}% | ${fixed(m.detailVsClean * 100, 0)}% | ${fixed(m.halo * 100, 1)}% | ${fixed(m.banding)} | ${fixed(m.chromaBlotch)} | ${fixed(m.flatResidual * 100, 0)}% | ${fixed(m.addedTexture * 100, 1)}% |`;
  });
  return [head, ...lines].join('\n');
}
