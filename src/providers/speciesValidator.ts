import { BIOCLIP2, optionalModelFitsDevice } from '../core/optionalModels';
import { SPECIES_MODEL, preprocessSpecies } from '../core/speciesModel';
import { decodeVector, normalise, rankSpecies, type SpeciesLabel, type Suggestion } from '../core/speciesMatch';
import { normaliseRegions, readSpeciesRegions } from '../core/speciesRegions';
import { speciesLabelsForRegions } from '../core/speciesArea';
import { checkGroupLabels, checkValidatorLabels, compareSpecies, groupFileNames, type SpeciesVerdict, type ValidatorLabels } from '../core/speciesValidator';
import type { SquareCrop } from '../core/subjectCrop';
import { friendlyToolError } from '../core/toolErrors';
import { packDeviceTier } from './desktopShell';
import { downloadOptionalModel, missingOptionalFiles, optionalModelStatus, readOptionalModelFile, removeOptionalModel, type OptionalModelStatus } from './optionalModels';
import { createOffThreadSession, type OffThreadSession } from './offThreadSession';
import { createModelSession } from './nativeSession';

/**
 * BioCLIP 2 species validator on the desktop (about 0.62 GB with its names; never offered on a phone or in a browser tab). It looks at
 * the same square crop BioCLIP used and ranks the same names, then `compareSpecies` says whether it agrees. Without
 * the pack, species suggestions work exactly as before, with no second opinion.
 */
/** The session runs in its own worker (offThreadSession.ts), so a 4 s inference never holds up the interface. */
interface Loaded { session: OffThreadSession; labels: ValidatorLabels; groups: SpeciesLabel[][] }
let loading: Promise<Loaded> | null = null;

const offeredHere = () => optionalModelFitsDevice(BIOCLIP2, packDeviceTier());

export async function validatorStatus(): Promise<OptionalModelStatus> {
  return offeredHere() ? optionalModelStatus(BIOCLIP2) : 'unavailable';
}
export async function downloadValidator(onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<void> {
  if (!offeredHere()) throw new Error(`${BIOCLIP2.name} is offered in the desktop app only.`);
  await downloadOptionalModel(BIOCLIP2, onProgress, signal);
}
export async function removeValidator(): Promise<void> { await releaseValidator(); await removeOptionalModel(BIOCLIP2); }
/** Let the loaded model go (its worker ends, so its memory comes back); the next call loads it again. */
export async function releaseValidator(): Promise<void> {
  const was = loading;
  loading = null;
  if (was) (await was.catch(() => null))?.session.release();
}

function load(): Promise<Loaded> {
  loading ??= (async () => {
    // Every extra group of names in the pack (mammals, reptiles, ...) is read and checked the same way.
    // An extra name list not downloaded yet (optional: not published when the pack was installed) is left out, so the
    // species names still work with the model and the main list; one that fails its check still stops the load.
    const missing = new Set(await missingOptionalFiles(BIOCLIP2));
    const groupNames = groupFileNames(BIOCLIP2.files).filter((name) => !missing.has(name));
    const [labelBytes, ...groupBytes] = await Promise.all([
      readOptionalModelFile(BIOCLIP2, 'labels'),
      ...groupNames.map((name) => readOptionalModelFile(BIOCLIP2, name)),
    ]);
    const text = new TextDecoder();
    const labels = checkValidatorLabels(JSON.parse(text.decode(labelBytes)));
    const groups = groupBytes.map((bytes) => checkGroupLabels(JSON.parse(text.decode(bytes))));
    // Native in the desktop app (src/providers/nativeSession.ts), else (or if that cannot open) its own worker. The 608 MB
    // encoder is handed to that worker, not copied, so this thread never holds it twice.
    const readModel = () => readOptionalModelFile(BIOCLIP2, 'model');
    const session = await createModelSession(BIOCLIP2.id, { model: BIOCLIP2, graph: 'model' }, readModel,
      async () => createOffThreadSession(BIOCLIP2.id, await readModel(), {
        onLost: () => { loading = null; }, outputs: ['embedding'],
        handOver: true, onThisThreadFallback: false,
        reread: async () => ({ bytes: await readModel() }),
      }), { outputs: ['embedding'] });
    return { session, labels, groups };
  })().catch((error) => {
    loading = null;
    console.warn('Species validator failed to load', error);
    throw new Error(friendlyToolError(error, 'species validator'));
  });
  return loading;
}

let vectorsKey = '';
let ranked: { labels: SpeciesLabel[]; vectors: Float32Array[] } | null = null;

function namesFor(labels: ValidatorLabels, groups: readonly (readonly SpeciesLabel[])[], regionIds?: readonly string[]) {
  const regions = regionIds?.length ? normaliseRegions(regionIds) : readSpeciesRegions();
  const key = regions.join(',');
  if (!ranked || vectorsKey !== key) {
    // The same names as BioCLIP ranks: the UK list (when Europe is among the regions), then world birds, then each
    // extra group (mammals, reptiles, ...) for the project's regions; a name already listed is not repeated.
    const list = speciesLabelsForRegions(labels.uk, labels.world, groups, regions);
    ranked = { labels: list, vectors: list.map(decodeVector) };
    vectorsKey = key;
  }
  return ranked;
}

/**
 * BioCLIP 2's own ranking of the names for a square crop, or null when the validator is not installed here. The
 * shares are relative among the configured names, not calibrated identity probabilities.
 */
export async function rankWithValidator(picture: CanvasImageSource & { width: number; height: number }, crop: SquareCrop,
  regionIds?: readonly string[]): Promise<Suggestion[] | null> {
  if (await validatorStatus() !== 'ready') return null;
  const { session, labels, groups } = await load();
  const size = SPECIES_MODEL.size;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas unavailable');
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture, crop.x, crop.y, crop.size, crop.size, 0, 0, size, size);
  const input = preprocessSpecies(context.getImageData(0, 0, size, size).data, size);
  const out = await session.run({ pixel_values: { data: input, dims: [1, 3, size, size] } });
  const embedding = normalise(Float32Array.from(out.embedding.data));
  const names = namesFor(labels, groups, regionIds);
  return rankSpecies(embedding, names.labels, names.vectors);
}

/**
 * BioCLIP 2's opinion on `suggested` (BioCLIP's top name, or null), from the same crop BioCLIP used. Returns null
 * when the validator is not installed here, so callers show BioCLIP's suggestion exactly as before.
 */
export async function validateSpecies(picture: CanvasImageSource & { width: number; height: number }, crop: SquareCrop,
  suggested: Pick<SpeciesLabel, 'scientific' | 'common'> | null, regionIds?: readonly string[]): Promise<SpeciesVerdict | null> {
  const ranked = await rankWithValidator(picture, crop, regionIds);
  return ranked ? compareSpecies(suggested, ranked) : null;
}
