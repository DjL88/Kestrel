/**
 * The models the analyse route may run, pinned to the same files (SHA-256 and size) the app's own packs use
 * (src/core/optionalModels.ts), fetched only from pinned sources: the authors' Hugging Face revision where the app's file
 * is byte-identical to it, else the models bucket's checksum folder (`<mirror>/<sha256>/<file>`, as the desktop build
 * reads it). Files are kept in a cache directory, never in Git, and checked again on every load. A model whose files
 * are missing or do not match is reported as unavailable; nothing is faked.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BIOCLIP2, RFDETR_NANO, SAM21_TINY, SIGLIP2_BASE, type OptionalModel } from '../../../src/core/optionalModels';
import type { AnalyseTask } from '../../../src/core/analyseWire';

/** The models bucket's checksum folder (public read), the source the desktop build's packs come from. */
export const DEFAULT_MODEL_MIRROR = 'https://storage.googleapis.com/kestrel-hosting-kestrel-models/bundled';

const HF_SIGLIP2 = 'https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/ba1f3b0843f24bc5417d38e19c37b287d719b2f4/onnx/';
const HF_SAM21 = 'https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX/resolve/814a066640debee5a91e70aa401fb8e17e030503/onnx/';

export interface PinnedFile {
  role: string;
  /** The name kept on disk (for SAM 2.1, the name its graph refers to, so the external data is found beside it). */
  disk: string;
  sha256: string;
  bytes: number;
  sources: string[];
}

export interface ServiceModel {
  task: AnalyseTask;
  id: string;
  /** Where the files come from, as the app's catalogue says (pinned revision). */
  version: string;
  files: PinnedFile[];
  /** Resident memory once loaded, measured natively, for the concurrency bound. */
  memoryMB: number;
}

function file(model: OptionalModel, role: string, mirror: string, upstream?: string, disk?: string): PinnedFile {
  const pin = model.files[role];
  if (!pin?.file) throw new Error(`No pinned file for ${model.id}/${role}`);
  const sources = [...(upstream ? [upstream] : []), `${mirror.replace(/\/+$/, '')}/${pin.sha256}/${pin.file}`];
  return { role, disk: disk ?? pin.file, sha256: pin.sha256, bytes: pin.bytes, sources };
}

const versionOf = (model: OptionalModel) => model.source;

/** The four analyse models, by task. `mirror` is the checksum folder (INFLIGHT_MODEL_MIRROR). */
export function analyseCatalogue(mirror = DEFAULT_MODEL_MIRROR): ServiceModel[] {
  return [
    { task: 'labels', id: SIGLIP2_BASE.id, version: versionOf(SIGLIP2_BASE), memoryMB: 400, files: [file(SIGLIP2_BASE, 'model', mirror, `${HF_SIGLIP2}vision_model_int8.onnx`)] },
    { task: 'boxes', id: RFDETR_NANO.id, version: versionOf(RFDETR_NANO), memoryMB: 300, files: [file(RFDETR_NANO, 'model', mirror)] },
    {
      task: 'outline', id: SAM21_TINY.id, version: versionOf(SAM21_TINY), memoryMB: 1600, files: [
        file(SAM21_TINY, 'encoder', mirror, `${HF_SAM21}vision_encoder_int8.onnx`, 'vision_encoder_int8.onnx'),
        file(SAM21_TINY, 'encoderdata', mirror, `${HF_SAM21}vision_encoder_int8.onnx_data`, 'vision_encoder_int8.onnx_data'),
        file(SAM21_TINY, 'decoder', mirror, `${HF_SAM21}prompt_encoder_mask_decoder.onnx`, 'prompt_encoder_mask_decoder.onnx'),
        file(SAM21_TINY, 'decoderdata', mirror, `${HF_SAM21}prompt_encoder_mask_decoder.onnx_data`, 'prompt_encoder_mask_decoder.onnx_data'),
      ],
    },
    // BioCLIP 2's ONNX export is the app's own conversion: only the models bucket carries it (no upstream ONNX file).
    { task: 'species', id: BIOCLIP2.id, version: versionOf(BIOCLIP2), memoryMB: 1500, files: Object.keys(BIOCLIP2.files).map((role) => file(BIOCLIP2, role, mirror)) },
  ];
}

export const pathOf = (dir: string, model: ServiceModel, pinned: PinnedFile) => join(dir, model.id, pinned.disk);

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

/** True when the file on disk has exactly the pinned size and SHA-256. */
export async function fileMatches(path: string, pinned: Pick<PinnedFile, 'sha256' | 'bytes'>): Promise<boolean> {
  try {
    if ((await stat(path)).size !== pinned.bytes) return false;
    return (await sha256Of(path)) === pinned.sha256;
  } catch { return false; }
}

/** Every file of the model present and matching its pin. */
export async function modelPresent(dir: string, model: ServiceModel): Promise<boolean> {
  for (const pinned of model.files) if (!(await fileMatches(pathOf(dir, model, pinned), pinned))) return false;
  return true;
}

/**
 * Fetches one pinned file into the cache (a temporary name first, renamed only once its size and SHA-256 match), trying
 * each pinned source in turn. Returns where it came from, or null when no source gave the pinned bytes.
 */
export async function fetchPinned(dir: string, model: ServiceModel, pinned: PinnedFile, fetcher: typeof fetch = fetch): Promise<string | null> {
  const target = pathOf(dir, model, pinned);
  if (await fileMatches(target, pinned)) return 'cache';
  await mkdir(dirname(target), { recursive: true });
  for (const source of pinned.sources) {
    const temp = `${target}.part`;
    try {
      const response = await fetcher(source, { redirect: 'follow' });
      if (!response.ok || !response.body) continue;
      await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), createWriteStream(temp));
      if (await fileMatches(temp, pinned)) { await rename(temp, target); return source; }
    } catch { /* the next source */ }
    await rm(temp, { force: true });
  }
  return null;
}

/** Fetches every file of every model it can; says per model whether it is now present. Never throws for a missing model. */
export async function fetchCatalogue(dir: string, models: readonly ServiceModel[], fetcher?: typeof fetch, log: (line: string) => void = () => {}): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {};
  for (const model of models) {
    let ok = true;
    for (const pinned of model.files) {
      const from = await fetchPinned(dir, model, pinned, fetcher);
      if (!from) { ok = false; log(`${model.id}/${pinned.role}: not available from its pinned sources`); break; }
      log(`${model.id}/${pinned.role}: ${from === 'cache' ? 'already present' : 'fetched'} (${pinned.sha256.slice(0, 12)}…)`);
    }
    out[model.id] = ok;
  }
  return out;
}

/**
 * The models baked into the image by default: every task whose files a pinned source can give today. BioCLIP 2
 * (`species`) is left out only because its ONNX export is not in the models bucket yet; once the owner uploads it, add it
 * here and the image carries all four. A build that cannot bake a required model fails rather than ship without it.
 */
export const BAKED_TASKS_REQUIRED: readonly AnalyseTask[] = ['labels', 'boxes', 'outline'];

/** Parses INFLIGHT_BAKE_REQUIRE ("labels boxes outline", commas or spaces); unset or blank gives the default list. */
export function requiredTasks(value: string | undefined): AnalyseTask[] {
  const words = (value ?? '').split(/[\s,]+/).filter(Boolean);
  if (!words.length) return [...BAKED_TASKS_REQUIRED];
  if (words.length === 1 && words[0] === 'none') return [];
  return words as AnalyseTask[];
}

/**
 * The required tasks whose model is not present after a bake (by task, in the catalogue's order). A task the catalogue
 * does not know is reported too, so a misspelt requirement fails the build instead of passing silently.
 */
export function missingRequired(present: Record<string, boolean>, models: readonly ServiceModel[], required: readonly string[]): string[] {
  const missing: string[] = [];
  for (const task of required) {
    const model = models.find((m) => m.task === task);
    if (!model || present[model.id] !== true) missing.push(task);
  }
  return missing;
}
