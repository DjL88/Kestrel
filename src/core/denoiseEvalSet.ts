import { BASELINE_DENOISERS, type EvalDenoiser } from './denoiseEval';
import { denoiseBudget } from './ownDenoise';
import { guardedOwnDenoise, ownDenoise } from './ownDenoiseImage';

/** InFlight's own denoise, judged blind: the noise is read from the picture, ISO is only a fallback. */
export const OWN_DENOISERS: readonly EvalDenoiser[] = [0.35, 0.6].map(strength => ({
  id: 'own-' + strength, label: `Own: strength ${strength} x budget, blind noise reading`,
  run: (noisy, w, h, { iso, liftEv }) => ownDenoise(noisy, w, h, { strength: Math.min(1, strength * denoiseBudget(iso, liftEv)), iso }).pixels,
}));
export const OWN_GUARDED: EvalDenoiser = {
  id: 'own-guarded', label: 'Own: strength 0.6 x budget, with the quality guard',
  run: (noisy, w, h, { iso, liftEv }) => guardedOwnDenoise(noisy, w, h, { strength: Math.min(1, 0.6 * denoiseBudget(iso, liftEv)), iso }).pixels,
};

/** Every denoiser the runner compares: today's baselines first, then InFlight's own. */
export const ALL_EVAL_DENOISERS: readonly EvalDenoiser[] = [...BASELINE_DENOISERS, ...OWN_DENOISERS, OWN_GUARDED];
