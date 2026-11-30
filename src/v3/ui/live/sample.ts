/**
 * Small RGBA samples of what is on screen, for the histogram and the checks (no engine call, no new render):
 * - `samplePicture(url)`: the picture shown (the exact render's preview), at most `edge` px on the long side;
 * - `sampleBitmap(bitmap, width, height)`: the working stage (the engine's proxy) at the same size, so the clipped-sky
 *   measure can compare the two pixel for pixel.
 * Both return null when the browser cannot read pixels (no canvas), never a made-up picture.
 */
import { useEffect, useState } from 'react';
import type { Rgba } from '../checksInput';

export const SAMPLE_EDGE = 384;

function canvasOf(width: number, height: number): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d', { willReadFrequently: true });
}

export function sampleSize(width: number, height: number, edge = SAMPLE_EDGE): { width: number; height: number } {
  const scale = Math.min(1, edge / Math.max(1, width, height));
  return { width: Math.max(8, Math.round(width * scale)), height: Math.max(8, Math.round(height * scale)) };
}

export function sampleBitmap(source: CanvasImageSource, width: number, height: number): Rgba | null {
  const context = canvasOf(width, height);
  if (!context) return null;
  try {
    context.drawImage(source, 0, 0, width, height);
    const data = context.getImageData(0, 0, width, height).data;
    return { data, width, height };
  } catch {
    return null;
  }
}

export async function samplePicture(url: string, edge = SAMPLE_EDGE): Promise<Rgba | null> {
  if (typeof Image === 'undefined') return null;
  const image = new Image();
  image.decoding = 'async';
  image.src = url;
  try {
    await image.decode();
  } catch {
    return null;
  }
  if (!image.naturalWidth || !image.naturalHeight) return null;
  const size = sampleSize(image.naturalWidth, image.naturalHeight, edge);
  return sampleBitmap(image, size.width, size.height);
}

/** The sample of a picture URL, kept until the URL changes. */
export function usePictureSample(url: string | null): Rgba | null {
  const [sample, setSample] = useState<{ url: string; rgba: Rgba | null } | null>(null);
  useEffect(() => {
    if (!url) return undefined;
    let live = true;
    void samplePicture(url).then((rgba) => { if (live) setSample({ url, rgba }); });
    return () => { live = false; };
  }, [url]);
  return sample && sample.url === url ? sample.rgba : null;
}
