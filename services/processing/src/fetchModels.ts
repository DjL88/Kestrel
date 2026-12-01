/**
 * Fetches the analyse models into the cache directory from their pinned sources (image build or first start):
 *   INFLIGHT_MODELS_DIR=/models node --import tsx src/fetchModels.ts [task ...]
 * Each file is checked against its pinned size and SHA-256 before it is kept. A model no source can give is reported
 * and left out (the service then says it is unavailable); this never fails the build for a missing model.
 */
import { analyseCatalogue, fetchCatalogue } from './analyseModels';

const dir = process.env.INFLIGHT_MODELS_DIR?.trim();
if (!dir) { console.error('Set INFLIGHT_MODELS_DIR to the folder the models are kept in.'); process.exit(2); }
const wanted = new Set(process.argv.slice(2));
const models = analyseCatalogue(process.env.INFLIGHT_MODEL_MIRROR?.trim() || undefined).filter((m) => !wanted.size || wanted.has(m.task));
const present = await fetchCatalogue(dir, models, undefined, (line) => console.log(line));
console.log(Object.entries(present).map(([id, ok]) => `${id}: ${ok ? 'present' : 'UNAVAILABLE'}`).join('\n'));
