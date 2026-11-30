/**
 * The preview as RGBA, and the resizes the device does with a canvas (drawImage, high-quality smoothing), done here
 * without one: area averaging when shrinking, bilinear when enlarging. In memory only.
 */
import jpeg from 'jpeg-js';
import type { AnalyseImage } from '../../../src/core/analyseWire';

export interface Rgba { rgba: Uint8ClampedArray; width: number; height: number }

export class AnalyseRefusal extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); this.name = 'AnalyseRefusal'; }
}

/** The preview's pixels, checked against the size the request says. */
export function decodePreview(image: AnalyseImage, bytes: Uint8Array): Rgba {
  if (image.format === 'rgba') {
    return { rgba: new Uint8ClampedArray(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), width: image.width, height: image.height };
  }
  let decoded: { width: number; height: number; data: Uint8Array };
  try {
    decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 2, maxMemoryUsageInMB: 64 });
  } catch { throw new AnalyseRefusal('BAD_IMAGE', 'The preview is not a readable JPEG.'); }
  if (decoded.width !== image.width || decoded.height !== image.height) throw new AnalyseRefusal('SIZE', 'The preview is not the size the request says.');
  return { rgba: new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength), width: decoded.width, height: decoded.height };
}

/** Weights of the source cells [start, end) covering one destination cell along an axis (area average), or a bilinear pair. */
function axisTaps(srcStart: number, srcLength: number, srcSize: number, dstSize: number): { index: Int32Array; weight: Float32Array; offsets: Int32Array } {
  const scale = srcLength / dstSize;
  const index: number[] = [];
  const weight: number[] = [];
  const offsets = new Int32Array(dstSize + 1);
  for (let d = 0; d < dstSize; d += 1) {
    offsets[d] = index.length;
    if (scale > 1) {
      const a = srcStart + d * scale, b = a + scale;
      for (let s = Math.floor(a); s < Math.ceil(b); s += 1) {
        const w = Math.min(b, s + 1) - Math.max(a, s);
        if (w > 0) { index.push(Math.min(srcSize - 1, Math.max(0, s))); weight.push(w / scale); }
      }
    } else {
      const x = Math.min(srcSize - 1, Math.max(0, srcStart + (d + 0.5) * scale - 0.5));
      const x0 = Math.floor(x), x1 = Math.min(srcSize - 1, x0 + 1), t = x - x0;
      index.push(x0, x1); weight.push(1 - t, t);
    }
  }
  offsets[dstSize] = index.length;
  return { index: Int32Array.from(index), weight: Float32Array.from(weight), offsets };
}

/** `drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh)`: the source rectangle resized to dw x dh, RGBA. */
export function drawScaled(src: Rgba, sx: number, sy: number, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  const xs = axisTaps(sx, sw, src.width, dw), ys = axisTaps(sy, sh, src.height, dh);
  // Horizontal pass into float rows for every source row the vertical pass needs, then vertical.
  const rows = new Map<number, Float32Array>();
  const rowOf = (y: number) => {
    let row = rows.get(y);
    if (row) return row;
    row = new Float32Array(dw * 4);
    for (let d = 0; d < dw; d += 1) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = xs.offsets[d]; k < xs.offsets[d + 1]; k += 1) {
        const i = (y * src.width + xs.index[k]) * 4, w = xs.weight[k];
        r += src.rgba[i] * w; g += src.rgba[i + 1] * w; b += src.rgba[i + 2] * w; a += src.rgba[i + 3] * w;
      }
      row[d * 4] = r; row[d * 4 + 1] = g; row[d * 4 + 2] = b; row[d * 4 + 3] = a;
    }
    rows.set(y, row);
    return row;
  };
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let d = 0; d < dh; d += 1) {
    const acc = new Float32Array(dw * 4);
    for (let k = ys.offsets[d]; k < ys.offsets[d + 1]; k += 1) {
      const row = rowOf(ys.index[k]), w = ys.weight[k];
      for (let i = 0; i < acc.length; i += 1) acc[i] += row[i] * w;
    }
    out.set(acc, d * dw * 4); // Uint8ClampedArray rounds and clamps
  }
  return out;
}
