# Denoise validation harness

Judges any denoiser on a **synthetic** chart (feather lines, fur, weave, glyphs, a hard step, smooth bright and dark
gradients) with Poisson-Gaussian sensor noise at several ISOs, on RGB and on a simulated Bayer mosaic. It runs in CI with
no network, files or models, and is deterministic.

```bash
npx tsx scripts/denoise-eval/run.ts --out results.md
npm test   # src/core/denoiseEval.test.ts pins the harness itself
```

Code: `src/core/denoiseEvalScene.ts` (chart, noise), `denoiseEvalMetrics.ts` (metrics), `denoiseEval.ts` (runner, baselines),
`denoiseEvalSet.ts` (the denoisers compared). Metric definitions are in the doc comments of `EvalMetrics`.

Synthetic results show behaviour on this chart under this noise model. They are not photographic truth and there is no
combined "quality score". Real camera files are judged by the owner on their own frames.
