import { BASELINE_DENOISERS, type EvalDenoiser } from './denoiseEval';

/** Every denoiser the runner compares: today's baselines first, then InFlight's own as it lands. */
export const ALL_EVAL_DENOISERS: readonly EvalDenoiser[] = [...BASELINE_DENOISERS];
