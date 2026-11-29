/**
 * Denoise validation harness runner. SYNTHETIC data only: a chart drawn in code plus a Poisson-Gaussian sensor model.
 * No network, no files read, no models. Prints a markdown table; `--out <file>` also writes it.
 *
 *   npx tsx scripts/denoise-eval/run.ts [--out results.md] [--size 256]
 *
 * What the numbers do not show: real camera files, real RAW demosaicing, real noise correlation or fixed-pattern noise.
 */
import { writeFileSync } from 'node:fs';
import { formatEvalTable, runDenoiseEval } from '../../src/core/denoiseEval';
import { ALL_EVAL_DENOISERS } from '../../src/core/denoiseEvalSet';

const args = process.argv.slice(2);
const value = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const size = Number(value('--size') ?? 256);
const table = formatEvalTable(runDenoiseEval({ size, denoisers: ALL_EVAL_DENOISERS }));
const text = `# Denoise harness results (synthetic chart, ${size} px, Poisson-Gaussian sensor model)\n\n${table}\n`;
console.log(text);
const out = value('--out');
if (out) writeFileSync(out, text);
