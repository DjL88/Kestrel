/**
 * Synthetic pictures for the style-calibration tests and the recovery proof: a deterministic scene with smooth
 * gradients, texture, saturated and muted colour patches, and a known recipe rendered through Kestrel's own maths.
 * No photographs.
 */
import { applyPhotoEdit, type PhotoEdit } from './photoEdits';
import type { Rgba8 } from './styleAlign';

export function syntheticScene(width: number, height: number, seed = 1): Rgba8 {
  let s = seed >>> 0;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const blobs = Array.from({ length: 40 }, () => ({
    x: rand() * width, y: rand() * height, r: (0.03 + rand() * 0.12) * width,
    c: [rand(), rand(), rand()].map((v) => 0.15 + 0.8 * v), sat: rand(),
  }));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const u = x / width;
      const v = y / height;
      const base = 0.08 + 0.75 * (0.6 * u + 0.4 * (1 - v));
      let rgb = [base * 0.95, base, base * 1.05];
      for (const b of blobs) {
        const d = Math.hypot(x - b.x, y - b.y);
        if (d < b.r) {
          const t = 1 - d / b.r;
          const k = Math.min(1, t * 2.5);
          rgb = rgb.map((c, i) => c * (1 - k) + b.c[i] * k * (0.6 + 0.4 * b.sat));
        }
      }
      const tex = 0.04 * Math.sin(x * 0.37 + Math.sin(y * 0.11) * 3) * Math.cos(y * 0.29);
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c += 1) data[i + c] = Math.round(Math.min(1, Math.max(0, rgb[c] + tex)) * 255);
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

/** The neutral picture with a recipe applied by Kestrel's own 8-bit render (the editor's export maths). */
export function rendered(img: Rgba8, edit: PhotoEdit): Rgba8 {
  const data = new Uint8ClampedArray(img.data);
  applyPhotoEdit(data, edit);
  return { width: img.width, height: img.height, data };
}

/** Crop (fractions) and resize to `outWidth` by area averaging, like an export at a smaller size. */
export function cropResize(img: Rgba8, crop: { x: number; y: number; w: number; h: number }, outWidth: number): Rgba8 {
  const x0 = crop.x * img.width;
  const y0 = crop.y * img.height;
  const cw = crop.w * img.width;
  const ch = crop.h * img.height;
  const outHeight = Math.round((outWidth * ch) / cw);
  const data = new Uint8ClampedArray(outWidth * outHeight * 4);
  const sx = cw / outWidth;
  const sy = ch / outHeight;
  for (let y = 0; y < outHeight; y += 1) {
    const ya = Math.floor(y0 + y * sy);
    const yb = Math.max(ya + 1, Math.floor(y0 + (y + 1) * sy));
    for (let x = 0; x < outWidth; x += 1) {
      const xa = Math.floor(x0 + x * sx);
      const xb = Math.max(xa + 1, Math.floor(x0 + (x + 1) * sx));
      const sum = [0, 0, 0];
      let n = 0;
      for (let yy = ya; yy < Math.min(img.height, yb); yy += 1) for (let xx = xa; xx < Math.min(img.width, xb); xx += 1) {
        const i = (yy * img.width + xx) * 4;
        sum[0] += img.data[i]; sum[1] += img.data[i + 1]; sum[2] += img.data[i + 2]; n += 1;
      }
      const o = (y * outWidth + x) * 4;
      for (let c = 0; c < 3; c += 1) data[o + c] = Math.round(sum[c] / Math.max(1, n));
      data[o + 3] = 255;
    }
  }
  return { width: outWidth, height: outHeight, data };
}

/** ±`amount` levels of deterministic noise, standing in for JPEG compression. */
export function noisy(img: Rgba8, amount = 1.5, seed = 7): Rgba8 {
  let s = seed >>> 0;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const data = new Uint8ClampedArray(img.data);
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c += 1) data[i + c] = Math.round(data[i + c] + (rand() * 2 - 1) * amount);
  return { width: img.width, height: img.height, data };
}
