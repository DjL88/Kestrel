/**
 * RAW quality gate metrics: how a Kestrel develop compares with the camera's own JPEG of the same frame.
 *
 * Pure: no files, no clock. Pictures are display-encoded sRGB in 8 or 16 bits, interleaved, row by row.
 *
 * - Detail: on the sharpest 100% crops, the RMS of the luma Laplacian (fine detail and edge contrast), Kestrel divided by
 *   the camera. 1.0 means as crisp as the camera's JPEG; below 1.0 is softer.
 * - Noise: in the flattest areas, the spread of the luma left after a 5 x 5 blur, Kestrel divided by the camera.
 * - Colour and tone: block means across the whole frame in OKLab; mean differences (Kestrel minus camera) of L, a and
 *   b, the mean OKLab distance, a tone curve (Kestrel L against camera L) and the contrast and chroma ratios.
 *
 * Detail and noise are measured on each picture separately over the same area, so they do not depend on exact
 * alignment. Colour and tone use block averages, which a pixel or two of misalignment barely moves.
 */

export interface Picture {
  width: number;
  height: number;
  /** 3 (RGB) or 4 (RGBA, alpha ignored). */
  channels: number;
  data: Uint8Array | Uint8ClampedArray | Uint16Array;
  /** 255 for 8-bit, 65535 for 16-bit. */
  max: number;
}

/** Where a camera pixel (cx, cy) lies in the developed picture: (cx * scale + offsetX, cy * scale + offsetY). */
export interface Mapping {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export const IDENTITY: Mapping = { scale: 1, offsetX: 0, offsetY: 0 };

/** Rec. 709 luma of display-encoded values. */
export const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** Display-encoded sRGB (0..1) to OKLab (Björn Ottosson's matrices). L is 0..1. */
export function srgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const lr = toLinear(r), lg = toLinear(g), lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** A picture turned by a TIFF/EXIF orientation (1 to 8), as a new picture. */
export function orient(picture: Picture, orientation: number): Picture {
  if (orientation === 1 || orientation < 1 || orientation > 8) return picture;
  const { width: W, height: H, channels: c, data } = picture;
  const swap = orientation >= 5;
  const width = swap ? H : W, height = swap ? W : H;
  const out = new (data.constructor as new (n: number) => Picture['data'])(width * height * c);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sx: number, sy: number;
      switch (orientation) {
        case 2: sx = W - 1 - x; sy = y; break;
        case 3: sx = W - 1 - x; sy = H - 1 - y; break;
        case 4: sx = x; sy = H - 1 - y; break;
        case 5: sx = y; sy = x; break;
        case 6: sx = y; sy = H - 1 - x; break;
        case 7: sx = W - 1 - y; sy = H - 1 - x; break;
        default: sx = W - 1 - y; sy = x; break; // 8
      }
      const from = (sy * W + sx) * c, to = (y * width + x) * c;
      for (let k = 0; k < c; k += 1) out[to + k] = data[from + k];
    }
  }
  return { width, height, channels: c, data: out, max: picture.max };
}

/** One pixel as 0..1 RGB, clamped to the picture's edge. Bilinear when (x, y) is not whole. */
function sample(p: Picture, x: number, y: number, out: Float32Array, at: number) {
  const { width: w, height: h, channels: c, data, max } = p;
  if (Number.isInteger(x) && Number.isInteger(y)) {
    const i = ((Math.min(h - 1, Math.max(0, y)) * w) + Math.min(w - 1, Math.max(0, x))) * c;
    out[at] = data[i] / max; out[at + 1] = data[i + 1] / max; out[at + 2] = data[i + 2] / max;
    return;
  }
  const x0 = Math.min(w - 1, Math.max(0, Math.floor(x))), y0 = Math.min(h - 1, Math.max(0, Math.floor(y)));
  const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const fx = Math.min(1, Math.max(0, x - x0)), fy = Math.min(1, Math.max(0, y - y0));
  for (let k = 0; k < 3; k += 1) {
    const a = data[(y0 * w + x0) * c + k], b = data[(y0 * w + x1) * c + k];
    const d = data[(y1 * w + x0) * c + k], e = data[(y1 * w + x1) * c + k];
    out[at + k] = ((a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy) / max;
  }
}

/** A w x h crop at camera coordinates (x0, y0), read through `mapping`, as 0..1 RGB. */
export function crop(p: Picture, x0: number, y0: number, w: number, h: number, mapping: Mapping = IDENTITY): Float32Array {
  const out = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      sample(p, (x0 + x) * mapping.scale + mapping.offsetX, (y0 + y) * mapping.scale + mapping.offsetY, out, (y * w + x) * 3);
    }
  }
  return out;
}

export function lumaOf(rgb: Float32Array): Float32Array {
  const out = new Float32Array(rgb.length / 3);
  for (let i = 0; i < out.length; i += 1) out[i] = luma(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
  return out;
}

/** RMS of the 4-neighbour Laplacian over the interior. */
export function laplacianRms(y: Float32Array, w: number, h: number): number {
  let sum = 0, n = 0;
  for (let r = 1; r < h - 1; r += 1) {
    for (let c = 1; c < w - 1; c += 1) {
      const i = r * w + c;
      const v = 4 * y[i] - y[i - 1] - y[i + 1] - y[i - w] - y[i + w];
      sum += v * v; n += 1;
    }
  }
  return n ? Math.sqrt(sum / n) : 0;
}

/** RMS of the central-difference gradient magnitude over the interior. */
export function gradientRms(y: Float32Array, w: number, h: number): number {
  let sum = 0, n = 0;
  for (let r = 1; r < h - 1; r += 1) {
    for (let c = 1; c < w - 1; c += 1) {
      const i = r * w + c;
      const gx = (y[i + 1] - y[i - 1]) / 2, gy = (y[i + w] - y[i - w]) / 2;
      sum += gx * gx + gy * gy; n += 1;
    }
  }
  return n ? Math.sqrt(sum / n) : 0;
}

/** Local range (max − min) over a (2r+1) x (2r+1) window, edges clamped. */
export function localRange(y: Float32Array, w: number, h: number, r: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let row = 0; row < h; row += 1) {
    for (let col = 0; col < w; col += 1) {
      let lo = Infinity, hi = -Infinity;
      for (let dy = -r; dy <= r; dy += 1) {
        const yy = Math.min(h - 1, Math.max(0, row + dy));
        for (let dx = -r; dx <= r; dx += 1) {
          const v = y[yy * w + Math.min(w - 1, Math.max(0, col + dx))];
          if (v < lo) lo = v; if (v > hi) hi = v;
        }
      }
      out[row * w + col] = hi - lo;
    }
  }
  return out;
}

/** Where the 9 x 9 neighbourhood counts as texture (display luminance range, 0..1), for the posterisation measure. */
export const POSTER_TEXTURE = 0.1;
/** A pixel whose 3 x 3 neighbourhood spans less than this (about 3 levels of 255) is flat. */
export const POSTER_FLAT = 0.012;

/**
 * Posterisation: the share of textured pixels (9 x 9 range at least POSTER_TEXTURE) whose 3 x 3 neighbourhood is flat.
 * Sharpening clamped hard to the neighbourhood's range pins neighbours to the same value: flat patches inside foliage
 * with crisp outlines (the "painted" look), which the Laplacian detail ratio scores as more detail, not less.
 */
export function flatInTexture(y: Float32Array, w: number, h: number): number {
  const r9 = localRange(y, w, h, 4), r3 = localRange(y, w, h, 1);
  let textured = 0, flat = 0;
  for (let row = 4; row < h - 4; row += 1) {
    for (let col = 4; col < w - 4; col += 1) {
      const i = row * w + col;
      if (r9[i] < POSTER_TEXTURE) continue;
      textured += 1;
      if (r3[i] < POSTER_FLAT) flat += 1;
    }
  }
  return textured ? flat / textured : 0;
}

/** A (2r+1) x (2r+1) box blur, edges clamped. */
export function boxBlur(y: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(y.length), out = new Float32Array(y.length);
  const n = 2 * r + 1;
  for (let row = 0; row < h; row += 1) {
    for (let c = 0; c < w; c += 1) {
      let s = 0;
      for (let k = -r; k <= r; k += 1) s += y[row * w + Math.min(w - 1, Math.max(0, c + k))];
      tmp[row * w + c] = s / n;
    }
  }
  for (let row = 0; row < h; row += 1) {
    for (let c = 0; c < w; c += 1) {
      let s = 0;
      for (let k = -r; k <= r; k += 1) s += tmp[Math.min(h - 1, Math.max(0, row + k)) * w + c];
      out[row * w + c] = s / n;
    }
  }
  return out;
}

/** Noise: the standard deviation of luma minus its 5 x 5 blur, away from the crop's edge. */
export function noiseSigma(y: Float32Array, w: number, h: number): number {
  const blur = boxBlur(y, w, h, 2);
  let sum = 0, sq = 0, n = 0;
  for (let r = 2; r < h - 2; r += 1) {
    for (let c = 2; c < w - 2; c += 1) {
      const v = y[r * w + c] - blur[r * w + c];
      sum += v; sq += v * v; n += 1;
    }
  }
  if (!n) return 0;
  const mean = sum / n;
  return Math.sqrt(Math.max(0, sq / n - mean * mean));
}

/** Normalised cross-correlation of two equal-length signals (1 = same shape, whatever the brightness and contrast). */
export function ncc(a: Float32Array, b: Float32Array): number {
  let sa = 0, sb = 0;
  for (let i = 0; i < a.length; i += 1) { sa += a[i]; sb += b[i]; }
  const ma = sa / a.length, mb = sb / b.length;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] - ma, y = b[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

/** A small luma thumbnail of the camera grid: block means of `block` x `block` pixels, read through `mapping`. */
export function thumbnail(p: Picture, cw: number, ch: number, block: number, mapping: Mapping = IDENTITY, step = 2): { w: number; h: number; y: Float32Array } {
  const w = Math.floor(cw / block), h = Math.floor(ch / block);
  const y = new Float32Array(w * h);
  const px = new Float32Array(3);
  for (let by = 0; by < h; by += 1) {
    for (let bx = 0; bx < w; bx += 1) {
      let s = 0, n = 0;
      for (let yy = 0; yy < block; yy += step) {
        for (let xx = 0; xx < block; xx += step) {
          sample(p, (bx * block + xx) * mapping.scale + mapping.offsetX, (by * block + yy) * mapping.scale + mapping.offsetY, px, 0);
          s += luma(px[0], px[1], px[2]); n += 1;
        }
      }
      y[by * w + bx] = s / n;
    }
  }
  return { w, h, y };
}
/** Correlation of `a` (aw wide) against `b` (bw wide) shifted by (dx, dy), over a window of a, every `step` samples. */
function shiftedNcc(a: Float32Array, aw: number, b: Float32Array, bw: number, x0: number, y0: number, w: number, h: number, dx: number, dy: number, step: number): number {
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
  for (let r = y0; r < y0 + h; r += step) {
    for (let c = x0; c < x0 + w; c += step) {
      const x = a[r * aw + c], y = b[(r + dy) * bw + c + dx];
      sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; n += 1;
    }
  }
  const va = saa - (sa * sa) / n, vb = sbb - (sb * sb) / n;
  return va > 0 && vb > 0 ? (sab - (sa * sb) / n) / Math.sqrt(va * vb) : 0;
}

/**
 * How the camera's JPEG (`camera`, already turned upright) sits on the developed picture. The scale is 1 when the two
 * are within 2% in size (the camera crops a few pixels off the sensor edge); otherwise the JPEG is a reduced copy and
 * the scale is the width ratio. The offset is found by maximising the luma correlation, first on 4 px block means (up
 * to `searchPx` either way), then to the pixel on a central crop.
 */
export function alignPictures(developed: Picture, camera: Picture, searchPx = 64): { mapping: Mapping; ncc: number } {
  const ratio = developed.width / camera.width;
  const scale = Math.abs(ratio - 1) < 0.02 && Math.abs(developed.height / camera.height - 1) < 0.02 ? 1 : ratio;
  const baseX = (developed.width - camera.width * scale) / 2, baseY = (developed.height - camera.height * scale) / 2;
  const b = 4, m = Math.ceil(searchPx / b);
  const cam = thumbnail(camera, camera.width, camera.height, b);
  // The developed thumbnail covers the camera frame plus the search margin on every side.
  const dev = thumbnail(developed, camera.width + 2 * m * b, camera.height + 2 * m * b, b, { scale, offsetX: baseX - m * b * scale, offsetY: baseY - m * b * scale });
  const ww = cam.w - 2 * m, wh = cam.h - 2 * m;
  let best = { dx: 0, dy: 0, score: -2 };
  if (ww >= 8 && wh >= 8) {
    const step = Math.max(1, Math.floor(Math.sqrt((ww * wh) / 40000)));
    for (let dy = -m; dy <= m; dy += 1) {
      for (let dx = -m; dx <= m; dx += 1) {
        const score = shiftedNcc(cam.y, cam.w, dev.y, dev.w, m, m, ww, wh, dx + m, dy + m, step);
        if (score > best.score) best = { dx, dy, score };
      }
    }
  }
  let offsetX = baseX + best.dx * b * scale, offsetY = baseY + best.dy * b * scale, score = best.score;
  // To the pixel: a central crop of the camera against a slightly larger developed crop.
  const size = Math.min(512, camera.width - 2 * b - 2, camera.height - 2 * b - 2);
  if (size >= 16) {
    const x0 = Math.floor((camera.width - size) / 2), y0 = Math.floor((camera.height - size) / 2);
    const big = size + 2 * b;
    const camY = lumaOf(crop(camera, x0, y0, size, size));
    const devY = lumaOf(crop(developed, x0 - b, y0 - b, big, big, { scale, offsetX, offsetY }));
    let fine = { dx: 0, dy: 0, score: -2 };
    for (let dy = -b; dy <= b; dy += 1) {
      for (let dx = -b; dx <= b; dx += 1) {
        const s = shiftedNcc(camY, size, devY, big, 0, 0, size, size, dx + b, dy + b, 1);
        if (s > fine.score) fine = { dx, dy, score: s };
      }
    }
    offsetX += fine.dx * scale; offsetY += fine.dy * scale; score = fine.score;
  }
  const round = (v: number) => (scale === 1 ? Math.round(v) : v);
  return { mapping: { scale, offsetX: round(offsetX), offsetY: round(offsetY) }, ncc: score };
}

export interface TileStat {
  x: number; y: number;
  cameraLap: number; kestrelLap: number;
  cameraStructure: number;
  meanLuma: number;
  clipped: number;
}

/** Per tile of the camera grid (tile x tile px): fine-detail energy of both, the camera's coarse structure, clipping. */
export function scanTiles(developed: Picture, camera: Picture, mapping: Mapping, tile = 64, border = 32): TileStat[] {
  const out: TileStat[] = [];
  for (let y = border; y + tile <= camera.height - border; y += tile) {
    for (let x = border; x + tile <= camera.width - border; x += tile) {
      const c = crop(camera, x, y, tile, tile), k = crop(developed, x, y, tile, tile, mapping);
      const cy = lumaOf(c), ky = lumaOf(k);
      let clipped = 0, sum = 0;
      for (let i = 0; i < cy.length; i += 1) {
        sum += cy[i];
        const r = c[i * 3], g = c[i * 3 + 1], b = c[i * 3 + 2];
        if (Math.max(r, g, b) >= 0.995 || Math.max(r, g, b) <= 0.005) clipped += 1;
      }
      out.push({
        x, y,
        cameraLap: laplacianRms(cy, tile, tile), kestrelLap: laplacianRms(ky, tile, tile),
        cameraStructure: gradientRms(boxBlur(cy, tile, tile, 2), tile, tile),
        meanLuma: sum / cy.length,
        clipped: clipped / cy.length,
      });
    }
  }
  return out;
}

/** The best integer shift (within ±radius) of a developed crop against the camera crop, by luma correlation. */
export function refineCrop(developed: Picture, camera: Picture, mapping: Mapping, x: number, y: number, size: number, radius = 3): { mapping: Mapping; ncc: number } {
  const cy = lumaOf(crop(camera, x, y, size, size));
  let best = { mapping, ncc: ncc(cy, lumaOf(crop(developed, x, y, size, size, mapping))) };
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      if (!dx && !dy) continue;
      const m = { ...mapping, offsetX: mapping.offsetX + dx, offsetY: mapping.offsetY + dy };
      const score = ncc(cy, lumaOf(crop(developed, x, y, size, size, m)));
      if (score > best.ncc) best = { mapping: m, ncc: score };
    }
  }
  return best;
}

export interface DetailCrop { x: number; y: number; size: number; ratio: number; gradientRatio: number; ncc: number; offsetX: number; offsetY: number; flatKestrel: number; flatCamera: number }
export interface NoiseTile { x: number; y: number; size: number; kestrel: number; camera: number }

const geomean = (values: number[]) => (values.length ? Math.exp(values.reduce((s, v) => s + Math.log(Math.max(v, 1e-9)), 0) / values.length) : 0);

/**
 * The sharpest areas: windows of `blocks` x `blocks` tiles with the most fine detail in both pictures (the geometric
 * mean, so neither picture alone picks them), with little clipping, kept at least one window apart.
 */
export function pickDetailWindows(tiles: TileStat[], tile: number, count: number, blocks = 3): { x: number; y: number; size: number }[] {
  const at = new Map(tiles.map(t => [`${t.x},${t.y}`, t]));
  const candidates: { x: number; y: number; score: number }[] = [];
  for (const t of tiles) {
    let c = 0, k = 0, clipped = 0, ok = true;
    for (let j = 0; j < blocks && ok; j += 1) {
      for (let i = 0; i < blocks; i += 1) {
        const u = at.get(`${t.x + i * tile},${t.y + j * tile}`);
        if (!u) { ok = false; break; }
        c += u.cameraLap; k += u.kestrelLap; clipped += u.clipped;
      }
    }
    if (!ok || clipped / (blocks * blocks) > 0.01) continue;
    candidates.push({ x: t.x, y: t.y, score: Math.sqrt(c * k) });
  }
  candidates.sort((a, b) => b.score - a.score);
  const size = tile * blocks;
  const chosen: { x: number; y: number; size: number }[] = [];
  for (const c of candidates) {
    if (chosen.length >= count) break;
    if (chosen.some(o => Math.abs(o.x - c.x) < 2 * size && Math.abs(o.y - c.y) < 2 * size)) continue;
    chosen.push({ x: c.x, y: c.y, size });
  }
  return chosen;
}

/**
 * The flattest unclipped mid-tone tiles, by the camera's coarse structure (so noise does not choose them), spread out:
 * no two closer than `spacing` tiles, so one patch of sky cannot supply them all.
 */
export function pickFlatTiles(tiles: TileStat[], count: number, tile = 64, spacing = 4): TileStat[] {
  const sorted = tiles
    .filter(t => t.clipped === 0 && t.meanLuma > 0.08 && t.meanLuma < 0.92)
    .sort((a, b) => a.cameraStructure - b.cameraStructure);
  const chosen: TileStat[] = [];
  for (const t of sorted) {
    if (chosen.length >= count) break;
    if (chosen.some(o => Math.abs(o.x - t.x) < spacing * tile && Math.abs(o.y - t.y) < spacing * tile)) continue;
    chosen.push(t);
  }
  return chosen;
}

export interface DetailResult {
  ratio: number; gradientRatio: number; crops: DetailCrop[];
  /** Posterisation: Kestrel's flat-in-texture share over the camera JPEG's, on the same crops (1 = as flat as the camera). */
  flatRatio: number; flatKestrel: number; flatCamera: number;
}
export interface NoiseResult { ratio: number; kestrelSigma8: number; cameraSigma8: number; tiles: NoiseTile[] }

export function measureDetail(developed: Picture, camera: Picture, mapping: Mapping, windows: { x: number; y: number; size: number }[]): DetailResult {
  const crops: DetailCrop[] = windows.map(w => {
    const refined = refineCrop(developed, camera, mapping, w.x, w.y, w.size);
    const cy = lumaOf(crop(camera, w.x, w.y, w.size, w.size));
    const ky = lumaOf(crop(developed, w.x, w.y, w.size, w.size, refined.mapping));
    return {
      x: w.x, y: w.y, size: w.size,
      ratio: laplacianRms(ky, w.size, w.size) / Math.max(1e-9, laplacianRms(cy, w.size, w.size)),
      gradientRatio: gradientRms(ky, w.size, w.size) / Math.max(1e-9, gradientRms(cy, w.size, w.size)),
      ncc: refined.ncc,
      offsetX: refined.mapping.offsetX, offsetY: refined.mapping.offsetY,
      flatKestrel: flatInTexture(ky, w.size, w.size), flatCamera: flatInTexture(cy, w.size, w.size),
    };
  });
  const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
  const flatKestrel = mean(crops.map(c => c.flatKestrel)), flatCamera = mean(crops.map(c => c.flatCamera));
  return {
    ratio: geomean(crops.map(c => c.ratio)), gradientRatio: geomean(crops.map(c => c.gradientRatio)), crops,
    flatRatio: flatKestrel / Math.max(1e-4, flatCamera), flatKestrel, flatCamera,
  };
}

/**
 * The noise an 8-bit picture has from its rounding alone: a uniform error of up to half a level, sigma 1/sqrt(12) of a
 * level (0.29 / 255). Neither picture is counted as quieter than this, so a camera JPEG whose sky was smoothed below its
 * own rounding (sigma 0.09 / 255 on the CC0 Z5 II samples) does not turn an invisible difference into "3.7 times the
 * camera's noise" (captain's decision, 1 Dec 2026).
 */
export const QUANTISATION_SIGMA = 1 / Math.sqrt(12) / 255;

export function measureNoise(developed: Picture, camera: Picture, mapping: Mapping, flat: { x: number; y: number }[], size: number): NoiseResult {
  const tiles: NoiseTile[] = flat.map(t => ({
    x: t.x, y: t.y, size,
    kestrel: noiseSigma(lumaOf(crop(developed, t.x, t.y, size, size, mapping)), size, size),
    camera: noiseSigma(lumaOf(crop(camera, t.x, t.y, size, size)), size, size),
  }));
  const k = tiles.map(t => t.kestrel), c = tiles.map(t => t.camera);
  const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  return {
    ratio: geomean(tiles.map(t => Math.max(QUANTISATION_SIGMA, t.kestrel) / Math.max(QUANTISATION_SIGMA, t.camera))),
    kestrelSigma8: median(k) * 255,
    cameraSigma8: median(c) * 255,
    tiles,
  };
}

export interface ColourResult {
  /** Kestrel minus camera, OKLab x 100 (L in percent). */
  dL: number; da: number; db: number;
  /** Mean OKLab distance x 100. */
  dE: number;
  /** Mean chroma, Kestrel divided by camera (above 1 is more saturated). */
  chromaRatio: number;
  blocks: number;
}

export interface ToneResult {
  /** The largest gap between the curves (OKLab L x 100) over bins with enough blocks. */
  maxDiff: number;
  /** Spread of L, Kestrel divided by camera (above 1 is more contrast). */
  contrastRatio: number;
  curve: { cameraL: number; kestrelL: number; blocks: number }[];
}

/** Block means across the frame, in OKLab; blocks the camera clipped are left out. */
export function measureColourTone(developed: Picture, camera: Picture, mapping: Mapping, block = 32, bins = 10): { colour: ColourResult; tone: ToneResult } {
  const bw = Math.floor(camera.width / block), bh = Math.floor(camera.height / block);
  const px = new Float32Array(3);
  const cam: [number, number, number][] = [], dev: [number, number, number][] = [];
  for (let by = 0; by < bh; by += 1) {
    for (let bx = 0; bx < bw; bx += 1) {
      let cr = 0, cg = 0, cb = 0, kr = 0, kg = 0, kb = 0, n = 0, clipped = 0;
      for (let y = 0; y < block; y += 2) {
        for (let x = 0; x < block; x += 2) {
          const X = bx * block + x, Y = by * block + y;
          sample(camera, X, Y, px, 0);
          if (Math.max(px[0], px[1], px[2]) >= 0.995) clipped += 1;
          cr += px[0]; cg += px[1]; cb += px[2];
          sample(developed, X * mapping.scale + mapping.offsetX, Y * mapping.scale + mapping.offsetY, px, 0);
          kr += px[0]; kg += px[1]; kb += px[2];
          n += 1;
        }
      }
      if (clipped / n > 0.02) continue;
      cam.push(srgbToOklab(cr / n, cg / n, cb / n));
      dev.push(srgbToOklab(kr / n, kg / n, kb / n));
    }
  }
  let dL = 0, da = 0, db = 0, dE = 0, cc = 0, kc = 0;
  const sums = Array.from({ length: bins }, () => ({ c: 0, k: 0, n: 0 }));
  let mc = 0, mk = 0;
  for (let i = 0; i < cam.length; i += 1) {
    const [l1, a1, b1] = cam[i], [l2, a2, b2] = dev[i];
    dL += l2 - l1; da += a2 - a1; db += b2 - b1;
    dE += Math.hypot(l2 - l1, a2 - a1, b2 - b1);
    cc += Math.hypot(a1, b1); kc += Math.hypot(a2, b2);
    mc += l1; mk += l2;
    const bin = sums[Math.min(bins - 1, Math.max(0, Math.floor(l1 * bins)))];
    bin.c += l1; bin.k += l2; bin.n += 1;
  }
  const n = Math.max(1, cam.length);
  mc /= n; mk /= n;
  let vc = 0, vk = 0;
  for (let i = 0; i < cam.length; i += 1) { vc += (cam[i][0] - mc) ** 2; vk += (dev[i][0] - mk) ** 2; }
  const curve = sums.filter(s => s.n > 0).map(s => ({ cameraL: (s.c / s.n) * 100, kestrelL: (s.k / s.n) * 100, blocks: s.n }));
  const enough = Math.max(5, Math.floor(n * 0.01));
  const maxDiff = curve.filter(p => p.blocks >= enough).reduce((m, p) => Math.max(m, Math.abs(p.kestrelL - p.cameraL)), 0);
  return {
    colour: { dL: (dL / n) * 100, da: (da / n) * 100, db: (db / n) * 100, dE: (dE / n) * 100, chromaRatio: cc > 0 ? kc / cc : 1, blocks: cam.length },
    tone: { maxDiff, contrastRatio: vc > 0 ? Math.sqrt(vk / vc) : 1, curve },
  };
}

export interface Comparison {
  mapping: Mapping;
  alignment: number;
  detail: DetailResult;
  noise: NoiseResult;
  colour: ColourResult;
  tone: ToneResult;
}

/** Everything the gate measures, for a developed picture and the camera's JPEG (upright, same frame). */
export function compare(developed: Picture, camera: Picture, options: { crops?: number; flatTiles?: number; tile?: number; mapping?: Mapping } = {}): Comparison {
  const tile = options.tile ?? 64;
  const aligned = options.mapping ? { mapping: options.mapping, ncc: 1 } : alignPictures(developed, camera);
  const tiles = scanTiles(developed, camera, aligned.mapping, tile);
  const windows = pickDetailWindows(tiles, tile, options.crops ?? 8);
  const flat = pickFlatTiles(tiles, options.flatTiles ?? 16, tile);
  return {
    mapping: aligned.mapping,
    alignment: aligned.ncc,
    detail: measureDetail(developed, camera, aligned.mapping, windows),
    noise: measureNoise(developed, camera, aligned.mapping, flat, tile),
    ...measureColourTone(developed, camera, aligned.mapping),
  };
}
