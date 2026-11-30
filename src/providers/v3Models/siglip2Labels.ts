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

let session: Promise<OffThreadSession> | null = null;

/** May V3 run the labels pack now (licence, owner switch, the person's choice, device, downloaded)? Never downloads. */
export async function labelsUsable(): Promise<boolean> {
  return (await v3PackState('subjectLabels')).decision.use === 'model';
}

function load(): Promise<OffThreadSession> {
  session ??= (async () => {
    const bytes = await readV3PackFile(SIGLIP2_BASE.id, 'model');
    return createOffThreadSession(SIGLIP2_BASE.id, bytes, { onLost: () => { session = null; }, outputs: ['pooler_output'] });
  })().catch((error) => { session = null; throw error; });
  return session;
}

/** Let the model go (its worker ends). */
export function releaseLabels(): void {
  const held = session;
  session = null;
  void held?.then((s) => s.release()).catch(() => undefined);
}

/** The picture squashed to 224 x 224 (as SigLIP's processor resizes, no crop), RGBA. */
function input224(picture: CanvasImageSource & { width: number; height: number }): Uint8ClampedArray {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(SIGLIP2_INPUT, SIGLIP2_INPUT) : Object.assign(document.createElement('canvas'), { width: SIGLIP2_INPUT, height: SIGLIP2_INPUT });
  const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) throw new Error('Canvas unavailable');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture, 0, 0, picture.width, picture.height, 0, 0, SIGLIP2_INPUT, SIGLIP2_INPUT);
  return context.getImageData(0, 0, SIGLIP2_INPUT, SIGLIP2_INPUT).data;
}

/**
 * The labels for one picture (best first; empty when unsure), or null when the pack is not usable here, so the caller
 * keeps its classical answer.
 */
export async function labelPicture(picture: CanvasImageSource & { width: number; height: number }, signal?: AbortSignal): Promise<{ label: string; score: number }[] | null> {
  if (!(await labelsUsable())) return null;
  const vectors = await readSiglip2LabelVectors();
  signal?.throwIfAborted?.();
  const model = await load();
  signal?.throwIfAborted?.();
  const out = await model.run({ pixel_values: { data: siglip2PixelValues(input224(picture)), dims: [1, 3, SIGLIP2_INPUT, SIGLIP2_INPUT] } });
  const pooled = out.pooler_output;
  if (!pooled || pooled.data.length !== vectors.dim) throw new Error('The subject labels model returned an unexpected result.');
  return labelsFromReading(readLabels(pooled.data, vectors));
}
