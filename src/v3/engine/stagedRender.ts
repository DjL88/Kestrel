/**
 * Fast re-renders for the V3 edit worker. The slow part of a high-ISO render (the own denoise and the other noise
 * reduction, master16.ts `editStageRgb16`) is kept per photo with the settings it was made with (`editStageKey`), so a
 * tone slider re-renders only the tone (`finishStageRgb16`). The result is value for value what
 * `frameAndEditRgb16(copy, 0, recipe, undefined)` gives (stagedRender.test.ts).
 */
import type { PhotoEdit } from '../../core/photoEdits';
import {
  editStageKey, editStageRgb16, finishAfterToneRgb16, finishBeforeToneRgb16, finishStageRgb16, type Rgb16Image,
} from '../../core/master16';
import { DEFAULT_FRAMING, lensCentre } from '../../core/photoFraming';

/** Denoised working copies (about 26 MB each at 2560 px) kept, for the photos most recently rendered. */
export const KEEP_STAGED = 2;

export type StageCache = Map<string, { key: string; picture: Rgb16Image }>;

const copyOf = (p: Rgb16Image): Rgb16Image => ({ width: p.width, height: p.height, data: p.data.slice() });

/** The working copy edited with `recipe`, reusing photo `id`'s kept stage when its settings match. `id` null keeps nothing. */
export function renderWorking(cache: StageCache, id: string | null, picture: Rgb16Image, recipe: PhotoEdit): Rgb16Image {
  const out = copyOf(stageOf(cache, id, picture, recipe).picture);
  finishStageRgb16(out, recipe);
  return out;
}

/**
 * The same render with the whole-photo tone pass handed to `tone` (the V3 edit worker splits it across helper threads,
 * tonePool.ts). Every other step runs here, in the same order, so the pixels are those of `renderWorking`.
 */
export async function renderWorkingSplit(
  cache: StageCache, id: string | null, picture: Rgb16Image, recipe: PhotoEdit,
  tone: (data: Uint16Array, recipe: PhotoEdit) => Promise<void>,
): Promise<Rgb16Image> {
  const out = copyOf(stageOf(cache, id, picture, recipe).picture);
  finishBeforeToneRgb16(out, recipe);
  await tone(out.data, recipe);
  finishAfterToneRgb16(out, recipe);
  return out;
}

/**
 * Photo `id`'s denoised stage for `recipe` (kept, or made and kept). The returned picture belongs to the cache: callers
 * copy before changing it. `id` null keeps nothing.
 */
export function stageOf(cache: StageCache, id: string | null, picture: Rgb16Image, recipe: PhotoEdit): { key: string; picture: Rgb16Image } {
  const key = editStageKey(recipe);
  let stage = id ? cache.get(id) : undefined;
  if (!stage || stage.key !== key) {
    const copy = copyOf(picture);
    editStageRgb16(copy, recipe, lensCentre(picture.width, picture.height, DEFAULT_FRAMING, 0));
    stage = { key, picture: copy };
  }
  if (id) keepStage(cache, id, stage);
  return stage;
}

/** Keep a stage made elsewhere (handed over by the other lane), dropping the oldest beyond KEEP_STAGED. */
export function keepStage(cache: StageCache, id: string, stage: { key: string; picture: Rgb16Image }): void {
  cache.delete(id);
  cache.set(id, stage);
  while (cache.size > KEEP_STAGED) cache.delete(cache.keys().next().value as string);
}
