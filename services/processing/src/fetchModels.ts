/**
 * Fetches the analyse models into the models folder from their pinned sources. The image build runs it by default, so
 * the models ship inside the image rather than being downloaded when the service starts:
 *   INFLIGHT_MODELS_DIR=/models node --import tsx src/fetchModels.ts [task ...]
 * Each file is checked against its pinned size and SHA-256 before it is kept. A model no source can give is reported.
 * The run fails (exit 1) when a required task is missing (INFLIGHT_BAKE_REQUIRE, default `BAKED_TASKS_REQUIRED`;
 * "none" requires nothing), so an image never ships quietly without a model it is meant to carry.
 */
import { analyseCatalogue, fetchCatalogue, missingRequired, requiredTasks } from './analyseModels';

const dir = process.env.INFLIGHT_MODELS_DIR?.trim();
if (!dir) { console.error('Set INFLIGHT_MODELS_DIR to the folder the models are kept in.'); process.exit(2); }
const wanted = new Set(process.argv.slice(2));
const models = analyseCatalogue(process.env.INFLIGHT_MODEL_MIRROR?.trim() || undefined).filter((m) => !wanted.size || wanted.has(m.task));
const present = await fetchCatalogue(dir, models, undefined, (line) => console.log(line));
console.log(Object.entries(present).map(([id, ok]) => `${id}: ${ok ? 'present' : 'UNAVAILABLE'}`).join('\n'));
const required = requiredTasks(process.env.INFLIGHT_BAKE_REQUIRE).filter((task) => !wanted.size || wanted.has(task));
const missing = missingRequired(present, models, required);
if (missing.length) {
  console.error(`Required models not baked: ${missing.join(', ')}. Their pinned sources did not give the pinned bytes.`);
  process.exit(1);
}
