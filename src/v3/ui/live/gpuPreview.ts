/**
 * The GPU draft (spec section 5, "How the targets are met", 2): while a slider, switch or Strength moves, the draft
 * recipe is drawn on the photo's proxy (the denoised working stage from the engine, `V3Engine.proxy`) on every
 * animation frame, with V2's `renderEditOnGpu` (src/providers/webglEdit.ts) imported unchanged. Masks are drawn by
 * `gpuMaskMix.ts`: the global pass, then one pass per mask with its local edit, blended by the mask's alpha.
 *
 * A draft creates no history and never reaches the engine. When the person lets go the engine renders the exact
 * picture (same maths as the export), and the view swaps to it; the status says "Preview" until then, never "Exact".
 * Without WebGL2 there is no fake preview: the caller says so in words.
 *
 * The pure parts (what is drawn) are unit-tested in gpuPreview.test.ts; the drawing needs a browser.
 */
import { validMotionBlur } from '../../../core/motionBlur';
import { MASK_EDIT_KEYS, maskIsActive, validColourPop, type LocalEdit, type Mask } from '../../../core/maskTypes';
import { DEFAULT_EDIT, type PhotoEdit } from '../../../core/photoEdits';
import { renderEditOnGpu } from '../../../providers/webglEdit';
import { blendByAlpha, type AlphaPlane } from './gpuMaskMix';

/** Recipe fields that live in the proxy already (the stage is denoised and healed), so the GPU does not redo them. */
const STAGE_FIELDS: readonly (keyof PhotoEdit)[] = ['denoise', 'denoiseLuminance', 'denoiseZones', 'denoiseOwn', 'trueDetailAi', 'upscale', 'captureSharpen', 'deblur'];

/** The global recipe the GPU draws: everything but the masks and what the stage already holds. */
export function globalDraftRecipe(recipe: PhotoEdit): PhotoEdit {
  const out: Record<string, unknown> = { ...recipe };
  delete out.masks;
  for (const field of STAGE_FIELDS) delete out[field];
  return out as unknown as PhotoEdit;
}

/** Mask keys that the GPU tone pass understands (the rest, detail and noise, wait for the exact render). */
const GPU_LOCAL_KEYS = new Set<string>(['exposure', 'brightness', 'warmth', 'colour', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'vibrance', 'texture', 'clarity', 'sharpen']);

/** A mask's local edit as a recipe of its own, applied on top of the globally edited picture (as the 16-bit path does). */
export function localEditRecipe(edit: LocalEdit | undefined): PhotoEdit | null {
  const out: Record<string, number> = { ...DEFAULT_EDIT } as unknown as Record<string, number>;
  let any = false;
  for (const key of MASK_EDIT_KEYS) {
    const value = edit?.[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value === 0 || !GPU_LOCAL_KEYS.has(key)) continue;
    out[key] = value;
    any = true;
  }
  return any ? (out as unknown as PhotoEdit) : null;
}

export interface DraftPass { id: string; recipe: PhotoEdit; alpha: Uint8Array }

/**
 * The passes for a draft: the global one, then each active mask that has an alpha in the proxy and a local tone edit,
 * in recipe order (at most 7 passes with V3's six areas). A mask whose shape changed since the proxy was made has no
 * matching alpha and waits for the exact render.
 */
export function draftPasses(recipe: PhotoEdit, alphas: readonly { id: string; alpha: Uint8Array }[]): { global: PhotoEdit; masks: DraftPass[] } {
  const byId = new Map(alphas.map((a) => [a.id, a.alpha]));
  const masks: DraftPass[] = [];
  for (const mask of (recipe.masks ?? []) as Mask[]) {
    if (!maskIsActive(mask)) continue;
    const alpha = byId.get(mask.id);
    const local = localEditRecipe(mask.edit);
    if (alpha && local) masks.push({ id: mask.id, recipe: local, alpha });
  }
  return { global: globalDraftRecipe(recipe), masks };
}

/** Whether this browser can draw the draft (WebGL2). Checked once. */
let gpuState: boolean | null = null;
export function gpuAvailable(): boolean {
  if (gpuState !== null) return gpuState;
  try {
    const canvas = document.createElement('canvas');
    gpuState = Boolean(canvas.getContext('webgl2'));
  } catch {
    gpuState = false;
  }
  return gpuState;
}

// The current shader lacks Colour Pop. Do not swap in an unfiltered or stale draft.
export const draftHasExactOnlyMasks = (recipe: PhotoEdit): boolean =>
  Boolean(recipe.masks?.some(mask => maskIsActive(mask) && (validMotionBlur(mask.motionBlur) || validColourPop(mask.colourPop))));

export interface DraftSource {
  bitmap: ImageBitmap | HTMLCanvasElement;
  width: number;
  height: number;
  alphas: readonly { id: string; alpha: Uint8Array }[];
}

/**
 * Draws one draft frame into `target` (sized to the proxy). Returns the time it took in ms, or null when the GPU path
 * cannot run (the caller then says that the live preview is not available, and waits for the exact picture).
 */
export function drawDraft(target: HTMLCanvasElement, source: DraftSource, recipe: PhotoEdit, scratch: { canvas: HTMLCanvasElement | null }): number | null {
  if (draftHasExactOnlyMasks(recipe)) return null;
  const started = performance.now();
  if (target.width !== source.width || target.height !== source.height) { target.width = source.width; target.height = source.height; }
  const context = target.getContext('2d');
  if (!context) return null;
  context.globalCompositeOperation = 'copy';
  context.drawImage(source.bitmap, 0, 0, source.width, source.height);
  context.globalCompositeOperation = 'source-over';
  const passes = draftPasses(recipe, source.alphas);
  if (!renderEditOnGpu(target, passes.global)) return null;
  if (passes.masks.length) {
    const layer = scratch.canvas ?? (scratch.canvas = document.createElement('canvas'));
    for (const pass of passes.masks) {
      if (layer.width !== target.width || layer.height !== target.height) { layer.width = target.width; layer.height = target.height; }
      const layerContext = layer.getContext('2d');
      if (!layerContext) return null;
      layerContext.globalCompositeOperation = 'copy';
      layerContext.drawImage(target, 0, 0);
      layerContext.globalCompositeOperation = 'source-over';
      if (!renderEditOnGpu(layer, pass.recipe)) return null;
      const plane: AlphaPlane = { alpha: pass.alpha, width: target.width, height: target.height };
      if (!blendByAlpha(target, layer, plane)) return null;
    }
  }
  return performance.now() - started;
}
