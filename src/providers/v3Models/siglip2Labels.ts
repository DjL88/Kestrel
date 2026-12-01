/**
 * The SigLIP 2 subject-labels runner for V3 (owner decision 30 Nov 2026; Apache-2.0, amber-low). Says what kind of
 * subject a photo shows (bird, aircraft, landscape and so on) from its small preview, so the edit, mask and framing can
 * suit it. Reached only through V3's licence-gated door: every call asks ./gate first, the image encoder's file is read
 * only through the gate's checked read (pinned SHA-256), and the session runs in its own worker. The label text vectors
 * are committed (src/assets/siglip2/vectors.json), so only the image encoder runs here. An unsure reading is "unknown"
 * (an empty list), never a guess (src/core/subjectLabels.ts).
 */
import { readSiglip2LabelVectors, readV3PackFile, v3PackState } from './gate';
import { SIGLIP2_BASE } from '../../core/optionalModels';
import { labelsFromReading, readLabels, siglip2PixelValues, SIGLIP2_INPUT } from '../../core/subjectLabels';
import { createOffThreadSession, type OffThreadSession } from '../offThreadSession';
import { createModelSession } from '../nativeSession';

let session: Promise<OffThreadSession> | null = null;

/** May V3 run the labels pack now (licence, owner switch, the person's choice, device, downloaded)? Never downloads. */
export async function labelsUsable(): Promise<boolean> {
  return (await v3PackState('subjectLabels')).decision.use === 'model';
}

function load(): Promise<OffThreadSession> {
  session ??= (async () => {
    // Native in the desktop app (src/providers/nativeSession.ts), else (or if that cannot open) its own worker.
    const read = (role: string) => readV3PackFile(SIGLIP2_BASE.id, role);
    return createModelSession(SIGLIP2_BASE.id, { model: SIGLIP2_BASE, graph: 'model' }, read,
      async () => createOffThreadSession(SIGLIP2_BASE.id, await read('model'), { onLost: () => { session = null; }, outputs: ['pooler_output'] }),
      { outputs: ['pooler_output'] });
  })().catch((error) => { session = null; throw error; });
  return session;
}

/** Let the model go (its worker ends). */
export function releaseLabels(): void {
  const held = session;
  session = null;
  void held?.then((s) => s.release()).catch(() => undefined);
}

/** A part of the picture, as fractions of it. */
type Region = { x: number; y: number; w: number; h: number };
const WHOLE: Region = { x: 0, y: 0, w: 1, h: 1 };

/** A subject smaller than this share of the frame is read again on its own crop when the whole frame is unsure. */
export const SMALL_SUBJECT_SHARE = 0.12;

/**
 * The square around a small subject box with room round it (three times its long side, at least a fifth of the frame's
 * short side), kept inside the frame: the subject fills enough of the 224 px input to be read. Null for a large or bad box.
 */
export function subjectCrop(box: Region | null | undefined, width: number, height: number): Region | null {
  if (!box || ![box.x, box.y, box.w, box.h].every(Number.isFinite) || !(box.w > 0 && box.h > 0)) return null;
  if (box.w * box.h >= SMALL_SUBJECT_SHARE) return null;
  const side = Math.min(Math.min(width, height), Math.max(3 * Math.max(box.w * width, box.h * height), 0.2 * Math.min(width, height)));
  const cx = (box.x + box.w / 2) * width, cy = (box.y + box.h / 2) * height;
  const x = Math.min(Math.max(0, cx - side / 2), width - side), y = Math.min(Math.max(0, cy - side / 2), height - side);
  return { x: x / width, y: y / height, w: side / width, h: side / height };
}

/** The picture (or a region of it) squashed to 224 x 224 (as SigLIP's processor resizes, no crop), RGBA. */
function input224(picture: CanvasImageSource & { width: number; height: number }, region: Region = WHOLE): Uint8ClampedArray {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(SIGLIP2_INPUT, SIGLIP2_INPUT) : Object.assign(document.createElement('canvas'), { width: SIGLIP2_INPUT, height: SIGLIP2_INPUT });
  const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) throw new Error('Canvas unavailable');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture, region.x * picture.width, region.y * picture.height, region.w * picture.width, region.h * picture.height, 0, 0, SIGLIP2_INPUT, SIGLIP2_INPUT);
  return context.getImageData(0, 0, SIGLIP2_INPUT, SIGLIP2_INPUT).data;
}

/**
 * The labels for one picture (best first; empty when unsure), or null when the pack is not usable here, so the caller
 * keeps its classical answer. When the whole frame is unsure and the subject finder's box is small (a heron far off in
 * a landscape), the subject's own crop is read once more; still unsure stays unknown.
 */
export async function labelPicture(picture: CanvasImageSource & { width: number; height: number }, signal?: AbortSignal, options: { subjectBox?: Region | null } = {}): Promise<{ label: string; score: number }[] | null> {
  if (!(await labelsUsable())) return null;
  const vectors = await readSiglip2LabelVectors();
  signal?.throwIfAborted?.();
  const model = await load();
  const read = async (region: Region) => {
    signal?.throwIfAborted?.();
    const out = await model.run({ pixel_values: { data: siglip2PixelValues(input224(picture, region)), dims: [1, 3, SIGLIP2_INPUT, SIGLIP2_INPUT] } });
    const pooled = out.pooler_output;
    if (!pooled || pooled.data.length !== vectors.dim) throw new Error('The subject labels model returned an unexpected result.');
    return labelsFromReading(readLabels(pooled.data, vectors));
  };
  const whole = await read(WHOLE);
  if (whole.length) return whole;
  const crop = subjectCrop(options.subjectBox, picture.width, picture.height);
  return crop ? read(crop) : whole;
}
