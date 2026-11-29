/// <reference lib="webworker" />
/**
 * Picture decoding inside the V3 workers: `createImageBitmap` (EXIF orientation honoured) onto an `OffscreenCanvas`.
 * Worker-side only (no `document`); pure maths stays in `src/core`.
 */
import { shownJpegSize } from '../../core/nefPreview';
import type { Rgb16Image } from '../../core/master16';
import { fitLongEdge } from './helpers';

export interface Rgba8 { width: number; height: number; data: Uint8ClampedArray }

function draw(bitmap: ImageBitmap, width: number, height: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('msgCouldNotDecode');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas;
}

/**
 * A picture decoded upright with its long edge at most `maxEdge` (a good downscale, never enlarged). JPEGs are shrunk
 * while they decode when the browser gets the turn right; the result's size is checked, and a mismatch decodes in full.
 */
export async function decodeSmall(blob: Blob, maxEdge: number): Promise<{ canvas: OffscreenCanvas; pixels: Rgba8 }> {
  let bitmap: ImageBitmap | null = null;
  const shown = await shownJpegSize(blob).catch(() => null);
  if (shown) {
    const target = fitLongEdge(shown.width, shown.height, maxEdge);
    try {
      const quick = await createImageBitmap(blob, { imageOrientation: 'from-image', resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'high' });
      if (quick.width === target.width && quick.height === target.height) bitmap = quick;
      else quick.close();
    } catch {
      bitmap = null;
    }
  }
  if (!bitmap) {
    const full = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const target = fitLongEdge(full.width, full.height, maxEdge);
    if (target.width === full.width && target.height === full.height) bitmap = full;
    else {
      try {
        bitmap = await createImageBitmap(full, { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'high' });
      } finally {
        full.close();
      }
    }
  }
  try {
    const canvas = draw(bitmap, bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    return { canvas, pixels: { width: image.width, height: image.height, data: image.data } };
  } finally {
    bitmap.close();
  }
}

/** A picture file at full size, upright, as a 16-bit picture (8-bit values times 257; nothing invented). */
export async function decodeFullToRgb16(blob: Blob): Promise<Rgb16Image> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  let rgba: Uint8ClampedArray;
  const { width, height } = bitmap;
  try {
    const canvas = draw(bitmap, width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
    rgba = context.getImageData(0, 0, width, height).data;
    canvas.width = 1; canvas.height = 1; // let the canvas memory go before the 16-bit copy grows
  } finally {
    bitmap.close();
  }
  const data = new Uint16Array(width * height * 3);
  for (let i = 0, o = 0; o < data.length; i += 4, o += 3) {
    data[o] = rgba[i] * 257; data[o + 1] = rgba[i + 1] * 257; data[o + 2] = rgba[i + 2] * 257;
  }
  return { width, height, data };
}

/** 8-bit RGBA pixels to a JPEG (or PNG) blob. */
export async function encodeRgba(rgba: Uint8ClampedArray, width: number, height: number, type: 'image/jpeg' | 'image/png', quality = 0.9): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('msgCouldNotEncode');
  context.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  return canvas.convertToBlob(type === 'image/jpeg' ? { type, quality } : { type });
}
