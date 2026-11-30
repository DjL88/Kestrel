/**
 * The GPU draft's proxy (pure; proxy.test.ts). Made in the foreground edit worker from a photo's denoised working stage
 * (stagedRender.ts), so the draft drawn by `renderEditOnGpu` (src/providers/webglEdit.ts) starts from the same pixels as
 * the exact render, minus the tone the GPU then applies on every frame:
 *
 * - an RGBA8 picture of the stage at <= 2048 px long edge on a computer, 1280 px on a phone;
 * - one 8-bit alpha plane per active mask (`effectiveAlpha` at proxy size), made again only when a mask's shape changes.
 *
 * Tonal masks (brightness range) read the stage's brightness here, before tone; the exact render reads it after tone,
 * so a brightness-range draft can differ slightly from Exact. The status never claims Exact for a draft.
 */
import { rgb16ToRgba, shrinkRgb16, type Rgb16Image } from '../../core/master16';
import { effectiveAlpha, lumaFromRgba8 } from '../../core/masks';
import { maskIsActive, type Mask } from '../../core/maskTypes';
import type { PhotoEdit } from '../../core/photoEdits';

export const PROXY_EDGE_COMPUTER = 2048;
export const PROXY_EDGE_PHONE = 1280;

/** The proxy's long-edge cap: a phone-sized screen gets the smaller one. Any other value is clamped to 256..2048. */
export function proxyEdge(requested: number | undefined, screenLongEdge?: number): number {
  if (Number.isFinite(requested) && (requested as number) > 0) return Math.round(Math.min(PROXY_EDGE_COMPUTER, Math.max(256, requested as number)));
  return screenLongEdge !== undefined && screenLongEdge <= 1000 ? PROXY_EDGE_PHONE : PROXY_EDGE_COMPUTER;
}

/** A mask's shape without its edit: two masks with the same key give the same alpha. */
export function maskShapeKey(mask: Mask, all: readonly Mask[]): string {
  const strip = (m: Mask) => { const { edit: _edit, ...shape } = m; return shape; };
  // A mask may be limited by others (intersections), so their shapes are part of its key.
  return JSON.stringify([strip(mask), all.filter((m) => m !== mask).map(strip)]);
}

export interface ProxyPixels {
  rgba: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
  maskAlphas: { id: string; alpha: Uint8Array; key: string }[];
}

/**
 * The proxy of a staged working copy. `previous` alphas whose shape key is unchanged are reused as they are, so moving a
 * mask's slider never recomputes its alpha.
 */
export function makeProxy(stage: Rgb16Image, recipe: PhotoEdit, edge: number, previous: readonly { id: string; alpha: Uint8Array; key: string }[] = []): ProxyPixels {
  const small = shrinkRgb16(stage, edge);
  const rgba = rgb16ToRgba(small);
  const masks = recipe.masks ?? [];
  const maskAlphas: ProxyPixels['maskAlphas'] = [];
  let luma: Float32Array | null = null;
  for (const mask of masks) {
    if (!maskIsActive(mask)) continue;
    const key = `${small.width}x${small.height}|${maskShapeKey(mask, masks)}`;
    const kept = previous.find((p) => p.id === mask.id && p.key === key);
    if (kept) { maskAlphas.push(kept); continue; }
    if (!luma && masks.some((m) => m.kind === 'tonal')) luma = lumaFromRgba8(rgba);
    const alpha = effectiveAlpha(mask, masks, small.width, small.height, {
      aspect: small.height / small.width, view: { x: 0, y: 0, w: 1, h: 1 }, ...(luma ? { luma } : {}),
    });
    const bytes = new Uint8Array(alpha.length);
    for (let i = 0; i < alpha.length; i += 1) bytes[i] = Math.round(Math.min(1, Math.max(0, alpha[i])) * 255);
    maskAlphas.push({ id: mask.id, alpha: bytes, key });
  }
  return { rgba, width: small.width, height: small.height, maskAlphas };
}
