/**
 * Image filters for V4, all O(pixels) whatever the radius: box blur, resampling and the guided filter
 * (He, Sun and Tang 2013), which smooths while keeping edges, so tone changes do not leave halos. Pure.
 */

/** Separable box blur of a single channel, radius r (window 2r+1), clamped edges. Returns a new array. */
export function boxBlur(src: Float32Array, width: number, height: number, r: number): Float32Array {
  const radius = Math.max(0, Math.round(r));
  if (radius === 0) return src.slice();
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const win = 2 * radius + 1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let acc = 0;
    for (let k = -radius; k <= radius; k += 1) acc += src[row + Math.min(width - 1, Math.max(0, k))];
    for (let x = 0; x < width; x += 1) {
      tmp[row + x] = acc / win;
      acc += src[row + Math.min(width - 1, x + radius + 1)] - src[row + Math.max(0, x - radius)];
    }
  }
  for (let x = 0; x < width; x += 1) {
    let acc = 0;
    for (let k = -radius; k <= radius; k += 1) acc += tmp[Math.min(height - 1, Math.max(0, k)) * width + x];
    for (let y = 0; y < height; y += 1) {
      out[y * width + x] = acc / win;
      acc += tmp[Math.min(height - 1, y + radius + 1) * width + x] - tmp[Math.max(0, y - radius) * width + x];
    }
  }
  return out;
}

/** Near-Gaussian blur: three box passes. */
export function gaussianish(src: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.round(sigma * 0.85));
  return boxBlur(boxBlur(boxBlur(src, width, height, r), width, height, r), width, height, r);
}

/** Area-average downscale by an integer factor. */
export function downscale(src: Float32Array, width: number, height: number, factor: number): { data: Float32Array; width: number; height: number } {
  const f = Math.max(1, Math.floor(factor));
  const w = Math.max(1, Math.floor(width / f)), h = Math.max(1, Math.floor(height / f));
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let acc = 0;
    for (let dy = 0; dy < f; dy += 1) { const row = (y * f + dy) * width + x * f; for (let dx = 0; dx < f; dx += 1) acc += src[row + dx]; }
    out[y * w + x] = acc / (f * f);
  }
  return { data: out, width: w, height: h };
}

/** Bilinear upscale of a small channel to width × height. */
export function upscale(src: Float32Array, sw: number, sh: number, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  const sx = sw / width, sy = sh / height;
  for (let y = 0; y < height; y += 1) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
      const a = src[y0 * sw + x0] + (src[y0 * sw + x1] - src[y0 * sw + x0]) * tx;
      const b = src[y1 * sw + x0] + (src[y1 * sw + x1] - src[y1 * sw + x0]) * tx;
      out[y * width + x] = a + (b - a) * ty;
    }
  }
  return out;
}

/** Self-guided filter: edge-preserving smoothing of `p`. eps is in the units of p squared. */
export function guidedFilter(p: Float32Array, width: number, height: number, r: number, eps: number): Float32Array {
  const n = p.length;
  const meanP = boxBlur(p, width, height, r);
  const sq = new Float32Array(n);
  for (let i = 0; i < n; i += 1) sq[i] = p[i] * p[i];
  const meanPP = boxBlur(sq, width, height, r);
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const variance = meanPP[i] - meanP[i] * meanP[i];
    a[i] = variance / (variance + eps);
    b[i] = meanP[i] - a[i] * meanP[i];
  }
  const ma = boxBlur(a, width, height, r), mb = boxBlur(b, width, height, r);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = ma[i] * p[i] + mb[i];
  return out;
}

/**
 * Fast guided filter (He and Sun 2015): the coefficients are found at a reduced size, brought back up and applied to
 * the full-size picture, so edges stay crisp while large radii stay cheap. `radius` is in full-size pixels.
 */
export function fastGuided(p: Float32Array, width: number, height: number, radius: number, eps: number): Float32Array {
  const factor = Math.max(1, Math.min(8, Math.floor(radius / 4)));
  if (factor === 1) return guidedFilter(p, width, height, radius, eps);
  const small = downscale(p, width, height, factor);
  const { data: q, width: w, height: h } = small;
  const r = Math.max(1, Math.round(radius / factor));
  const meanP = boxBlur(q, w, h, r);
  const sq = new Float32Array(q.length);
  for (let i = 0; i < q.length; i += 1) sq[i] = q[i] * q[i];
  const meanPP = boxBlur(sq, w, h, r);
  const a = new Float32Array(q.length), b = new Float32Array(q.length);
  for (let i = 0; i < q.length; i += 1) {
    const variance = meanPP[i] - meanP[i] * meanP[i];
    a[i] = variance / (variance + eps);
    b[i] = meanP[i] - a[i] * meanP[i];
  }
  const A = upscale(boxBlur(a, w, h, r), w, h, width, height);
  const B = upscale(boxBlur(b, w, h, r), w, h, width, height);
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 1) out[i] = A[i] * p[i] + B[i];
  return out;
}
