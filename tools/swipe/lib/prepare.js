// Browser only: read a chosen file on this device, decode it, make the 1,024 px working copy and the 256 px
// thumbnail, and hash. Nothing here uses the network, and no file name, path or GPS value is ever read.
import { sha256Hex } from './hash.js';
import { readExif } from './exif.js';
import { rgbaToLinear, linearToRgba, applyImage } from './colour.js';

export const MAX_EDGE = 1024;
export const THUMB_EDGE = 256;

function fit(w, h, edge) {
  const s = Math.min(1, edge / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

async function decode(file, bytes) {
  const blob = new Blob([bytes], { type: file.type || 'image/jpeg' });
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch { /* try an <img> */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode(); // browsers draw an <img> the right way up, using its EXIF orientation
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
}

function drawScaled(source, w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  return { canvas, ctx };
}

// Fast part: the hash of the file's own bytes, to skip photos that are already done.
export async function readSource(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { bytes, srcHash: await sha256Hex(bytes) };
}

// Decodes. Throws if the file cannot be opened here (for example HEIC in a browser without a HEIC decoder).
export async function prepareImage(file, bytes, { linear = true } = {}) {
  const exif = readExif(bytes);
  const bitmap = await decode(file, bytes);
  const sw = bitmap.width || bitmap.naturalWidth; const sh = bitmap.height || bitmap.naturalHeight;
  if (!sw || !sh) throw new Error('empty image');
  const big = fit(sw, sh, MAX_EDGE);
  const { canvas, ctx } = drawScaled(bitmap, big.w, big.h);
  bitmap.close?.();
  const rgba = ctx.getImageData(0, 0, big.w, big.h).data;
  const small = fit(big.w, big.h, THUMB_EDGE);
  const thumb = drawScaled(canvas, small.w, small.h);
  const thumbBytes = thumb.ctx.getImageData(0, 0, small.w, small.h).data;
  return {
    width: sw, height: sh, workWidth: big.w, workHeight: big.h, thumbWidth: small.w, thumbHeight: small.h,
    captured: exif.captured, hash: await sha256Hex(thumbBytes), linear: linear ? rgbaToLinear(rgba) : null, canvas,
  };
}

export function renderVariant(linear, params, w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const out = applyImage(linear, params);
  canvas.getContext('2d').putImageData(new ImageData(linearToRgba(out), w, h), 0, 0);
  return canvas;
}
