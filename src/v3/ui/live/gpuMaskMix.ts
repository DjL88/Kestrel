/**
 * The mask blend of the GPU draft: lays a locally edited copy of the picture over the globally edited one, weighted by
 * the mask's 8-bit alpha (the proxy's `maskAlphas`). Done with the browser's own canvas compositing (drawn on the GPU in
 * every current browser), so no second shader is needed: the edited copy is cut by the alpha ('destination-in') and
 * drawn over the base. The alpha canvas is cached per plane, so a slider drag reuses it on every frame.
 *
 * Pure helper `alphaToRgba` is unit-tested in gpuPreview.test.ts.
 */

export interface AlphaPlane { alpha: Uint8Array; width: number; height: number }

/** An alpha plane as RGBA pixels (white, with the mask as opacity), for a canvas the blend can use. */
export function alphaToRgba(plane: AlphaPlane): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(plane.width * plane.height * 4);
  const n = Math.min(plane.alpha.length, plane.width * plane.height);
  for (let i = 0, j = 0; i < n; i += 1, j += 4) { out[j] = 255; out[j + 1] = 255; out[j + 2] = 255; out[j + 3] = plane.alpha[i]; }
  return out;
}

const alphaCanvases = new WeakMap<Uint8Array, HTMLCanvasElement>();

function alphaCanvas(plane: AlphaPlane): HTMLCanvasElement | null {
  const cached = alphaCanvases.get(plane.alpha);
  if (cached && cached.width === plane.width && cached.height === plane.height) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = plane.width;
  canvas.height = plane.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.putImageData(new ImageData(alphaToRgba(plane), plane.width, plane.height), 0, 0);
  alphaCanvases.set(plane.alpha, canvas);
  return canvas;
}

/** Blends `layer` over `base` by the mask. False when the canvas cannot do it (the caller then waits for exact). */
export function blendByAlpha(base: HTMLCanvasElement, layer: HTMLCanvasElement, plane: AlphaPlane): boolean {
  const mask = alphaCanvas(plane);
  const layerContext = layer.getContext('2d');
  const baseContext = base.getContext('2d');
  if (!mask || !layerContext || !baseContext) return false;
  layerContext.globalCompositeOperation = 'destination-in';
  layerContext.drawImage(mask, 0, 0, layer.width, layer.height);
  layerContext.globalCompositeOperation = 'source-over';
  baseContext.drawImage(layer, 0, 0);
  return true;
}
