import { ownerSwitchOff } from '../core/featureSwitches';
import { createTimedSession } from './modelTiming';
import { Sha256Stream, sha256Hex } from '../core/sha256';
import { isDesktopApp } from './desktopShell';
import { getModel, hasModel, putModel, removeModel } from './modelStore';
import { installedModel } from './modelUpdater';
import { SPECIES_MODEL, centreSquare, preprocessSpecies } from '../core/speciesModel';
import { decodeVector, normalise, type SpeciesLabel } from '../core/speciesMatch';
import { normaliseRegions, readSpeciesRegions } from '../core/speciesRegions';
import { labelsOutsideRegions, speciesLabelsForRegions } from '../core/speciesArea';
import { friendlyToolError } from '../core/toolErrors';
import { subjectCrop, type SquareCrop } from '../core/subjectCrop';
import type { SubjectGrid } from '../core/maskTypes';
import { detectSubject } from './subjectDetector';
import { SUBJECT_MASK_STAND_IN } from '../core/subjectStandIn';
import { downloadGateModel, gateAvailable, removeGateModel } from './categoryGate';
import { GATE_MODEL } from '../core/categoryGate';
import { loadOrt, ortOptions } from './ortRuntime';

/** What the opt-in download fetches: the subject checker (category gate) and the species model. */
export const SPECIES_DOWNLOAD_BYTES = SPECIES_MODEL.bytes + GATE_MODEL.bytes;

export type SpeciesStatus = 'unavailable' | 'not-downloaded' | 'ready';

type Ort = typeof import('onnxruntime-web/wasm');
interface Loaded { ort: Ort; session: import('onnxruntime-web/wasm').InferenceSession }
interface Labels { labels: SpeciesLabel[]; vectors: Float32Array[] }

let loading: Promise<Loaded> | null = null;
let labelsLoading: Promise<Labels> | null = null;
let labelsKey = '';
let worldLoading: Promise<SpeciesLabel[]> | null = null;

/** Is the feature set up, and has the model been downloaded to this device? Never throws. */
export async function speciesStatus(): Promise<SpeciesStatus> {
  // Owner switch (featureSwitches.ts): hidden, not downloaded, not loaded. The person picks from the nearby-species list.
  if (!SPECIES_MODEL.url || ownerSwitchOff('species-id')) return 'unavailable';
  // Desktop builds include the checked ONNX file in their assets. No second
  // download or user permission is necessary after installing the app.
  if (isDesktopApp() && SPECIES_MODEL.bundled) return 'ready';
  // In a browser, names are offered only with the subject checker on the device too: an earlier download without it
  // is offered again, and then only the checker is fetched.
  const [species, gate] = await Promise.all([hasModel(SPECIES_MODEL.cache, SPECIES_MODEL.url), gateAvailable()]);
  return species && gate ? 'ready' : 'not-downloaded';
}

/** Download the model once, check it, and keep it on this device for offline use. */
export async function downloadSpeciesModel(onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<void> {
  if (!SPECIES_MODEL.url || ownerSwitchOff('species-id')) throw new Error('Species suggestions are not set up in this copy of InFlight.');
  try {
    // The subject checker first: a browser never has species names without the check that keeps aircraft from them.
    const gateShare = GATE_MODEL.bytes / SPECIES_DOWNLOAD_BYTES;
    await downloadGateModel((fraction) => onProgress(fraction * gateShare), signal);
    const speciesProgress = (fraction: number) => onProgress(gateShare + fraction * (1 - gateShare));
    if (await hasModel(SPECIES_MODEL.cache, SPECIES_MODEL.url)) { onProgress(1); return; }
    const response = await fetch(SPECIES_MODEL.url, { signal });
    if (!response.ok || !response.body) throw new Error('The model could not be downloaded.');
    const total = Number(response.headers.get('content-length')) || SPECIES_MODEL.bytes;
    const reader = response.body.getReader();
    // The file is checked as it arrives and kept as a list of pieces, so it is never held in memory a second time.
    const hash = new Sha256Stream();
    const pieces: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      hash.update(value);
      pieces.push(value);
      received += value.length;
      speciesProgress(Math.min(0.98, received / total));
    }
    if (received !== SPECIES_MODEL.bytes || hash.digest() !== SPECIES_MODEL.sha256) {
      throw new Error('The downloaded model does not match its checksum, so it was not kept. Try again.');
    }
    try {
      await putModel(SPECIES_MODEL.cache, SPECIES_MODEL.url, new Blob(pieces as BlobPart[], { type: 'application/octet-stream' }));
    } catch (storage) {
      console.warn('Species model could not be stored', storage);
      throw new Error('There is not enough room on this device to keep the model (about 90 MB). Free some space and try again.');
    }
    onProgress(1);
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    console.warn('Species model download failed', error);
    const text = error instanceof Error ? error.message : '';
    throw new Error(/checksum|could not be downloaded|not set up|not enough room/.test(text) ? text : friendlyToolError(error, 'species model'));
  }
}

export async function removeSpeciesModel(): Promise<void> {
  loading = null;
  await removeModel(SPECIES_MODEL.cache, SPECIES_MODEL.url);
  await removeGateModel();
}

function loadSession(): Promise<Loaded> {
  loading ??= (async () => {
    // A same-contract update from the signed manifest (already checked against its signed checksum) comes first.
    const updated = await installedModel('bioclip-image-int8');
    const stored = updated ? undefined : await getModel(SPECIES_MODEL.cache, SPECIES_MODEL.url);
    let bytes: Uint8Array;
    if (updated) {
      bytes = new Uint8Array(updated.bytes);
    } else if (stored) {
      bytes = new Uint8Array(await stored.arrayBuffer());
    } else if (isDesktopApp() && SPECIES_MODEL.bundled && SPECIES_MODEL.url) {
      // Native installer ships this asset: resolve it through the app's own
      // local asset protocol. Verify again before executing any model weights.
      const response = await fetch(SPECIES_MODEL.url);
      if (!response.ok) throw new Error('The packaged species model is missing. Reinstall InFlight.');
      bytes = new Uint8Array(await response.arrayBuffer());
      // The browser's own SHA-256, off the page's thread (the plain-script one held it for seconds).
      if (bytes.byteLength !== SPECIES_MODEL.bytes || await sha256Hex(bytes) !== SPECIES_MODEL.sha256)
        throw new Error('The packaged species model failed its integrity check. Reinstall InFlight.');
    } else {
      throw new Error('The species model has not been downloaded.');
    }
    const ort = await loadOrt(undefined, true);
    const session = await createTimedSession(ort, 'bioclip-image-int8', bytes, ortOptions());
    return { ort, session };
  })().catch((error) => {
    loading = null;
    console.warn('Species model failed to load', error);
    throw new Error(friendlyToolError(error, 'species model'));
  });
  return loading;
}

/**
 * The names the model can match, with their vectors ready to compare. Loaded on demand. The shipped list (UK birds and
 * mammals, about 0.1 MB) is always used. The world bird list (about 9 MB) and the world mammal list (Mammal Diversity
 * Database, about 6 MB), each fetched once beside the model, add the birds and mammals that occur in the person's chosen
 * regions. If either is missing the rest still works, so this never fails.
 */
/**
 * Species lists beside the model, after the world birds: mammals (Mammal Diversity Database), reptiles (The Reptile
 * Database), amphibians (GBIF Backbone), dragonflies and damselflies (World Odonata List) and European butterflies and
 * moths (Fauna Europaea). Built by tools/species/make_mammals.py and make_vectors.py; sizes and licences in NOTICE.md.
 */
export const EXTRA_GROUP_LISTS = ['species-mammals.json', 'species-reptiles.json', 'species-amphibians.json', 'species-odonata.json', 'species-lepidoptera.json'];

/**
 * The names for the given regions (the person's home regions when none are given): a project's "Where were these
 * taken?" choice passes its own, so a trip abroad is ranked against that place's species (src/core/speciesArea.ts).
 */
/**
 * The shipped UK list, if this build carries one. It was made with BioCLIP, which the model licence policy (28 Nov 2026) keeps
 * out of the default installer, so a glob (empty when the file is absent) stands in for a static import. Never fails.
 */
async function loadShippedLabels(): Promise<SpeciesLabel[]> {
  // TEST DOUBLE: browser tests only. A small synthetic list (tests/fixtures/stand-in-species-labels.json, served by the test).
  if (SUBJECT_MASK_STAND_IN) {
    try { const response = await fetch('/stand-in-species-labels.json'); return response.ok ? (await response.json() as { labels: SpeciesLabel[] }).labels : []; } catch { return []; }
  }
  try {
    const files = import.meta.glob('../assets/species/uk.json', { import: 'default' }) as Record<string, () => Promise<{ labels: SpeciesLabel[] }>>;
    const load = Object.values(files)[0];
    return load ? (await load()).labels : [];
  } catch { return []; }
}

export function loadSpeciesLabels(regionIds?: readonly string[]): Promise<Labels> {
  const regions = regionIds?.length ? normaliseRegions(regionIds) : readSpeciesRegions();
  const key = regions.join(',');
  if (labelsLoading && labelsKey === key) return labelsLoading;
  labelsKey = key;
  labelsLoading = (async () => {
    const shippedFile = await loadShippedLabels();
    let shipped = [...shippedFile];
    let world: SpeciesLabel[] = [];
    try {
      world = await loadWorldLabels();
      // The shipped names carry no family; take it from the world list so a doubtful bird can still be named by family.
      const familyOf = new Map(world.map((label) => [label.scientific.toLowerCase(), label.family]));
      shipped = shipped.map((label) => {
        const family = familyOf.get(label.scientific.toLowerCase());
        return family && !label.family ? { ...label, family } : label;
      });
    } catch (error) { console.warn('World species list unavailable; using the shipped list', error); }
    // The other groups, each from its own open checklist, filtered by region the same way. Their families come in Latin,
    // so they are not offered as fallback names until they have words in every language. A missing file is skipped.
    const extras: SpeciesLabel[][] = [];
    for (const file of EXTRA_GROUP_LISTS) {
      try {
        extras.push((await loadListBeside(file, file)).map(({ family: _family, ...label }) => label as SpeciesLabel));
      } catch (error) { console.warn(`Species list ${file} unavailable`, error); }
    }
    const labels = speciesLabelsForRegions(shipped, world, extras, regions);
    return { labels, vectors: labels.map(decodeVector) };
  })();
  return labelsLoading;
}

let outsideLoading: Promise<Labels> | null = null;
let outsideKey = '';
/**
 * World birds and mammals recorded only outside the given regions, with their vectors (about 20 MB in memory for
 * Europe). Used only to notice that a project may have been shot elsewhere, and only while that is still unanswered.
 * Missing lists give an empty set, so nothing is asked.
 */
export function loadOutsideLabels(regionIds: readonly string[]): Promise<Labels> {
  const key = normaliseRegions(regionIds).join(',');
  if (outsideLoading && outsideKey === key) return outsideLoading;
  outsideKey = key;
  outsideLoading = (async () => {
    const lists: SpeciesLabel[][] = [];
    try { lists.push(await loadWorldLabels()); } catch { /* no world birds: nothing to compare */ }
    try { lists.push((await loadListBeside('species-mammals.json', 'species-mammals.json')).map(({ family: _family, ...label }) => label as SpeciesLabel)); } catch { /* no mammals */ }
    const labels = labelsOutsideRegions(lists, regionIds);
    return { labels, vectors: labels.map(decodeVector) };
  })();
  return outsideLoading;
}

/** Frees the outside-region names once the project's place is settled. */
export function releaseOutsideLabels(): void { outsideLoading = null; outsideKey = ''; }

function loadWorldLabels(): Promise<SpeciesLabel[]> {
  worldLoading ??= loadListBeside('species-world.json', 'world list').catch((error) => { worldLoading = null; throw error; });
  return worldLoading;
}

const besideLoads = new Map<string, Promise<SpeciesLabel[]>>();
/** A name list stored beside the species model, checked to have the same 512 numbers per name as its image half. */
function loadListBeside(name: string, what: string): Promise<SpeciesLabel[]> {
  let loading = besideLoads.get(name);
  if (!loading) {
    loading = (async () => {
      const url = SPECIES_MODEL.url.replace(/[^/]*$/, name);
      if (!url || url === name) return [];
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${what} ${response.status}`);
      const file = await response.json() as { dimensions?: number; labels?: SpeciesLabel[] };
      if (file.dimensions !== 512 || !Array.isArray(file.labels)) throw new Error(`${what} is not in the expected format`);
      return file.labels;
    })();
    loading.catch(() => besideLoads.delete(name));
    besideLoads.set(name, loading);
  }
  return loading;
}

/** What the model "sees" in a picture, as a unit-length vector. Runs on this device. */
export async function embedPicture(picture: CanvasImageSource & { width: number; height: number }, crop?: SquareCrop): Promise<Float32Array> {
  const { ort, session } = await loadSession();
  const size = SPECIES_MODEL.size;
  const square = crop ?? centreSquare(picture.width, picture.height);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas unavailable');
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture, square.x, square.y, square.size, square.size, 0, 0, size, size);
  const input = preprocessSpecies(context.getImageData(0, 0, size, size).data, size);
  const results = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, size, size]) });
  return normalise(Float32Array.from(results[session.outputNames[0]].data as Float32Array));
}

export interface PictureAnalysis {
  /** Where the subject is, when one was found. Used to show it and to choose what the species model looks at. */
  grid: SubjectGrid | null;
  embedding: Float32Array;
}

/**
 * One source-bound crop shared by the general animal/aircraft category gate
 * and the species embedding. When the local mask model is absent or uncertain,
 * both models use the same centred square instead of analysing different areas.
 * A crop is only a model input, never a keeper decision or confirmed species.
 */
export async function speciesSubjectCrop(picture: HTMLCanvasElement): Promise<{ crop: SquareCrop; grid: SubjectGrid | null }> {
  let grid: SubjectGrid | null = null;
  try {
    const found = await detectSubject(picture);
    if (found.assessment.usable) grid = found.grid;
  } catch { /* No reliable subject: both classifiers use the same centre square. */ }
  return { grid, crop: subjectCrop(picture.width, picture.height, grid) };
}

/** Find the subject once and classify the same pixels used for manual checks. */
export async function analysePicture(picture: HTMLCanvasElement): Promise<PictureAnalysis> {
  const { grid, crop } = await speciesSubjectCrop(picture);
  return { grid, embedding: await embedPicture(picture, crop) };
}
