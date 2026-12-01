import { createOffThreadSession, type ModelInput, type ModelTensor, type OffThreadSession } from './offThreadSession';
import { createModelSession, isNativeSession } from './nativeSession';
import { ortPlanForHeavyWorker } from './ortRuntime';
import { SAM21_EXTERNAL_DATA, SAM21_TINY } from '../core/optionalModels';
import { samMaskSize, type SamBox, type SamMask, type SamPrompt } from '../core/efficientSam';
import { SAM2_INPUT, readSam2Answer, sam2BoxMask, sam2FromUnitPlanar, sam2PixelValues, sam2PixelValuesFrom, sam2Points, sam2TapMask, type Sam2Answer } from '../core/sam2';
import { findSubjectClassical, type SubjectFound } from '../core/classicalSubject';
import { fuseSubjectBox, grownPromptBox, refineSubjectMask, samPromptFor, type FracBox, type FusedBox, type ScoredBox, type SubjectMaskResult } from '../core/subjectMaskFusion';
import { friendlyToolError } from '../core/toolErrors';
import { downloadOptionalModel, optionalModelStatus, readOptionalModelFile, removeOptionalModel, type OptionalModelStatus } from './optionalModels';

/**
 * SAM 2.1 hiera-tiny, an optional download (src/core/optionalModels.ts SAM21_TINY), for two jobs:
 *   - the automatic subject outline (`autoSubjectMask`): a box from the camera's AF area, the subject finder and the
 *     classical subject (src/core/subjectMaskFusion.ts fuseSubjectBox), SAM 2.1's mask for it, refined by our own
 *     classical steps; with the pack missing, switched off or failing, the classical subject exactly as today;
 *   - tap to select (`encodePhoto` then `selectSubjects`), the interface src/providers/tapSelect.ts keeps.
 * The encoder reads a photo once (about 2.4 s natively on the laptop, longer in the browser), always in a background
 * worker: it is too heavy for the page's own thread, so where no worker can start it is not run and the fallback is
 * used. The decoder answers each prompt from that reading in a fraction of a second. Nothing is fetched here: the pack's
 * files are read from this device, each checked against its pinned SHA-256 (src/providers/optionalModels.ts).
 */
interface Loaded { encoder: OffThreadSession; decoder: OffThreadSession }
let loading: Promise<Loaded> | null = null;

export const sam2Status = (): Promise<OptionalModelStatus> => optionalModelStatus(SAM21_TINY);
export const downloadSam2 = (onProgress: (fraction: number) => void, signal?: AbortSignal) => downloadOptionalModel(SAM21_TINY, onProgress, signal);
export async function removeSam2(): Promise<void> {
  const current = loading;
  loading = null;
  encodings.clear();
  if (current) await current.then(({ encoder, decoder }) => { encoder.release(); decoder.release(); }).catch(() => undefined);
  await removeOptionalModel(SAM21_TINY);
}

function load(): Promise<Loaded> {
  loading ??= (async () => {
    const read = (role: string) => readOptionalModelFile(SAM21_TINY, role);
    // A worker that stops after loading drops both sessions, so the next reading or tap starts fresh ones.
    const onLost = () => { loading = null; encodings.clear(); };
    const [enc, dec] = await Promise.all([
      // The encoder (the slow step, about 11 s a photo on one WebAssembly thread) runs natively in the desktop app, about
      // ten times faster (src/providers/nativeSession.ts); elsewhere, or if that cannot open, in its own worker on threads
      // from the core budget where the page is cross-origin isolated (one thread if they cannot start). Only ever in a
      // worker, so its graph and weights are handed over rather than copied (never held twice here), and read again if
      // the worker on threads cannot load them and one thread is tried.
      createModelSession(`${SAM21_TINY.id}.encoder`, { model: SAM21_TINY, graph: 'encoder', external: [{ role: 'encoderdata', path: SAM21_EXTERNAL_DATA.encoder.path }] }, read,
        async () => {
          const encoderFiles = async () => ({
            bytes: await read('encoder'), externalData: [{ path: SAM21_EXTERNAL_DATA.encoder.path, data: await read('encoderdata') }],
          });
          const first = await encoderFiles();
          return createOffThreadSession(`${SAM21_TINY.id}.encoder`, first.bytes, {
            onLost, onThisThreadFallback: false, externalData: first.externalData, handOver: true, reread: encoderFiles,
            plan: ortPlanForHeavyWorker(),
          });
        }),
      // The decoder too, natively in the desktop app: the encoder's reading stays on the native side, so each tap sends
      // only its points (measured: about 30 ms a tap on 4 threads, against 0.25-0.3 s in the worker).
      createModelSession(`${SAM21_TINY.id}.decoder`, { model: SAM21_TINY, graph: 'decoder', external: [{ role: 'decoderdata', path: SAM21_EXTERNAL_DATA.decoder.path }] }, read,
        async () => createOffThreadSession(`${SAM21_TINY.id}.decoder`, await read('decoder'), {
          onLost, outputs: DECODER_OUTPUTS, externalData: [{ path: SAM21_EXTERNAL_DATA.decoder.path, data: await read('decoderdata') }],
        }), { outputs: DECODER_OUTPUTS }),
    ]);
    return { encoder: enc, decoder: dec };
  })().catch((error) => {
    loading = null;
    console.warn('The subject outline model failed to load', error);
    throw new Error(friendlyToolError(error, 'subject outline model'));
  });
  return loading;
}

/**
 * Readings kept for the last few photos (about 16 MB each: three embeddings), keyed by the caller (for example the
 * original's SHA-256 and the crop). A background queue should read the photo on screen first, then its neighbours.
 */
export const KEPT_ENCODINGS = 3;
type Embeddings = Record<'image_embeddings.0' | 'image_embeddings.1' | 'image_embeddings.2', ModelTensor>;
/** `nativeKey`: the reading is also kept on the native side under this key (both sessions native), so taps refer to it. */
interface Encoding { embeddings: Embeddings; mask: { w: number; h: number }; nativeKey?: string }
const DECODER_OUTPUTS = ['iou_scores', 'pred_masks', 'object_score_logits'];
const EMBEDDINGS = ['image_embeddings.0', 'image_embeddings.1', 'image_embeddings.2'] as const;
let nativeReadings = 0;
const encodings = new Map<string, Encoding>();
const pending = new Map<string, Promise<Encoding>>();

export const isPhotoEncoded = (key: string) => encodings.has(key);

async function encodeInput(key: string, mask: { w: number; h: number }, input: () => Float32Array): Promise<Encoding> {
  const kept = encodings.get(key);
  if (kept) { encodings.delete(key); encodings.set(key, kept); return kept; }
  const running = pending.get(key);
  if (running) return running;
  const job = (async () => {
    const { encoder, decoder } = await load();
    const feeds = { pixel_values: { data: input(), dims: [1, 3, SAM2_INPUT, SAM2_INPUT] } };
    // Both native: the reading is kept there too (a new key per reading), and still comes back once for any fallback.
    const nativeKey = isNativeSession(encoder) && isNativeSession(decoder) ? `sam21-reading-${(nativeReadings += 1)}` : undefined;
    const out = nativeKey && isNativeSession(encoder)
      ? await encoder.runNative(feeds, { keep: { key: nativeKey, outputs: EMBEDDINGS } })
      : await encoder.run(feeds);
    const e0 = out['image_embeddings.0'], e1 = out['image_embeddings.1'], e2 = out['image_embeddings.2'];
    if (!e0 || !e1 || !e2) throw new Error('The subject outline model returned an unexpected result.');
    const encoding: Encoding = { embeddings: { 'image_embeddings.0': e0, 'image_embeddings.1': e1, 'image_embeddings.2': e2 }, mask, ...(nativeKey ? { nativeKey } : {}) };
    encodings.set(key, encoding);
    while (encodings.size > KEPT_ENCODINGS) encodings.delete(encodings.keys().next().value as string);
    return encoding;
  })().finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}

async function decode(encoding: Encoding, prompt: SamPrompt, size: { w: number; h: number }): Promise<Sam2Answer | null> {
  const feeds = sam2Points(prompt, size);
  if (!feeds) return null;
  const { decoder } = await load();
  const points: Record<string, ModelInput> = {
    input_points: { data: feeds.points, dims: [1, 1, feeds.count, 2] },
    input_labels: { data: feeds.labels, dims: [1, 1, feeds.count] },
    // A box is sent as its two corner points (labels 2 and 3): the same answer as the box input, measured.
    input_boxes: { data: new Float32Array(0), dims: [1, 0, 4] },
  };
  if (encoding.nativeKey && isNativeSession(decoder)) {
    const key = encoding.nativeKey;
    try {
      // Only the points cross: the reading is the one kept on the native side.
      return readSam2Answer(await decoder.runNative({ ...Object.fromEntries(EMBEDDINGS.map((name) => [name, { kept: key, output: name }])), ...points }));
    } catch (problem) {
      if (!/not kept/.test(String((problem as Error)?.message ?? problem))) throw problem;
      // Let go there (an older photo pushed it out): sent with this tap instead, as before.
    }
  }
  return readSam2Answer(await decoder.run({ ...encoding.embeddings, ...points }));
}

type Source = HTMLImageElement | HTMLCanvasElement | ImageBitmap;
const dims = (source: Source) => source instanceof HTMLImageElement ? { w: source.naturalWidth, h: source.naturalHeight } : { w: source.width, h: source.height };

/**
 * Read a photo once for tap to select. Masks come back at `samMaskSize` of the photo (long edge at most 1024), and taps
 * are given in those mask pixels. A second call with the same key reuses the reading.
 */
export async function encodePhoto(source: Source, key: string): Promise<{ w: number; h: number }> {
  const { w, h } = dims(source);
  const mask = samMaskSize(w, h);
  const encoding = await encodeInput(key, mask, () => {
    const canvas = document.createElement('canvas');
    canvas.width = SAM2_INPUT;
    canvas.height = SAM2_INPUT;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas unavailable');
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, w, h, 0, 0, SAM2_INPUT, SAM2_INPUT);
    return sam2PixelValues(context.getImageData(0, 0, SAM2_INPUT, SAM2_INPUT).data);
  });
  return encoding.mask;
}

/** One mask per subject, in the order given, from the photo read with `key`. Nothing to go on, or nothing seen: null. */
export async function selectSubjects(key: string, subjects: readonly SamPrompt[]): Promise<Array<SamMask | null>> {
  const encoded = encodings.get(key);
  if (!encoded) throw new Error('This photo has not been read for tap-to-select yet.');
  const results: Array<SamMask | null> = [];
  for (const subject of subjects) {
    const answer = await decode(encoded, subject, encoded.mask);
    results.push(answer ? sam2TapMask(answer, encoded.mask, subject) : null);
  }
  return results;
}

/**
 * Box-prompted masks for culling's masked sharpness: reads one picture already at 1024 x 1024 (planar RGB 0..1, as
 * EfficientSAM's `samInput` makes it) and answers each box (in mask pixels of `size`), without keeping the reading.
 */
export async function segmentBoxes(input: Float32Array, boxes: readonly SamBox[], size: { w: number; h: number }): Promise<Array<SamMask | null>> {
  const { encoder } = await load();
  const out = await encoder.run({ pixel_values: { data: sam2FromUnitPlanar(input), dims: [1, 3, SAM2_INPUT, SAM2_INPUT] } });
  const e0 = out['image_embeddings.0'], e1 = out['image_embeddings.1'], e2 = out['image_embeddings.2'];
  if (!e0 || !e1 || !e2) throw new Error('The subject outline model returned an unexpected result.');
  const encoding: Encoding = { embeddings: { 'image_embeddings.0': e0, 'image_embeddings.1': e1, 'image_embeddings.2': e2 }, mask: size };
  const masks: Array<SamMask | null> = [];
  for (const box of boxes) {
    const answer = await decode(encoding, { box }, size);
    masks.push(answer ? sam2BoxMask(answer, size) : null);
  }
  return masks;
}

let autoRuns = 0;
/** Times a box that cut the subject is grown and asked again. */
export const MAX_BOX_GROWTH = 2;

export interface AutoSubjectInput {
  /** The working picture (about 1024 px on the long edge), RGBA. */
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  /** Reuses a reading made for tap to select (the same picture), and keeps this one for later taps. */
  key?: string;
  /** The camera's AF area as fractions of the picture, from the file. */
  afBox?: FracBox | null;
  /** The subject finder's boxes (RF-DETR or the tandem) as fractions of the picture. */
  detections?: readonly ScoredBox[] | null;
  /** The classical subject already found on this picture; found here when not given. */
  classical?: SubjectFound | null;
  /** False keeps the model out (owner switch, a setting, a test): the classical result is returned unchanged. */
  useModel?: boolean;
}

/**
 * The automatic subject outline. Always answers: SAM 2.1's refined mask when the pack is ready and it finds the subject,
 * otherwise the classical subject exactly as findSubjectClassical gives it (or null when there is none).
 */
export async function autoSubjectMask(input: AutoSubjectInput): Promise<SubjectMaskResult | null> {
  const { rgba, width, height } = input;
  const classical = input.classical !== undefined ? input.classical : findSubjectClassical({ rgba, width, height, focusBox: input.afBox ?? null });
  const prompt = fuseSubjectBox({ afBox: input.afBox, detections: input.detections, classical });
  const fallback = () => refineSubjectMask({ rgba, width, height, sam: null, prompt, classical });
  if (input.useModel === false || !prompt) return fallback();
  try {
    if (await sam2Status() !== 'ready') return fallback();
    const size = { w: width, h: height };
    // Without a key the reading is used once and let go, so it never pushes out a photo kept for tap to select.
    const key = input.key ?? `auto-subject-${(autoRuns += 1)}`;
    try {
      const encoding = await encodeInput(key, size, () => sam2PixelValuesFrom(rgba, width, height));
      const ask = async (fused: FusedBox) => {
        const answer = await decode(encoding, samPromptFor(fused, encoding.mask.w, encoding.mask.h), encoding.mask);
        return refineSubjectMask({ rgba, width, height, sam: answer, prompt: fused, classical, afBox: input.afBox });
      };
      let fused = prompt;
      let best = await ask(fused);
      // A tight box that cut a wingtip or tail: grown on that side and asked again (the decoder is quick), at most twice.
      for (let round = 0; round < MAX_BOX_GROWTH && best?.method === 'sam2.1'; round += 1) {
        const grown = grownPromptBox(fused, best.weights, width, height);
        if (!grown) break;
        const next = await ask(grown);
        if (!next || next.method !== 'sam2.1' || next.confidence === 'low') break;
        fused = grown;
        best = next;
      }
      return best;
    } finally {
      if (!input.key) encodings.delete(key);
    }
  } catch (problem) {
    console.warn('The subject outline model could not run; using the classical subject.', problem);
    return fallback();
  }
}
