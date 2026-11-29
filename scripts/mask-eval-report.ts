// Prints the subject-mask evaluation table (synthetic composites with true alpha). Usage: npm run eval:masks
import { allScenes } from '../src/core/maskEval/synthScenes';
import { runHarness, toMarkdown } from '../src/core/maskEval/harness';
import { hardBoxBaseline, softOvalBaseline } from '../src/core/maskEval/baselines';

const seed = Number(process.argv[2] ?? 1);
console.log(`Synthetic scenes, seed ${seed}, 320×240. Real feather and fur performance is NOT verified by this table.\n`);
console.log(toMarkdown(runHarness({ 'Hard box': hardBoxBaseline, 'Soft oval (#1964)': softOvalBaseline }, allScenes(seed, 320, 240))));
