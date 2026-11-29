/**
 * Edge-aware refinement of a soft mask against the photo (the guided filter of He, Sun and Tang, 2010).
 *
 * Inside each small window the refined mask is a straight-line function of the photo's brightness, fitted to the
 * coarse mask. Where the photo has an edge (a feather against the sky) the mask takes that edge; where the photo is
 * flat the mask is simply smoothed. It moves the mask's edge, never the picture, and invents nothing.
 */

/** Box mean with a window of (2r + 1)², clipped at the borders, via a summed-area table. */
function boxMean(values: Float32Array, width: number, height: number, r: number): Float32Array {
  const stride = width + 1;
  const table = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      row += values[y * width + x];
      table[(y + 1) * stride + x + 1] = table[y * stride + x + 1] + row;
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - r), y1 = Math.min(height, y + r + 1);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - r), x1 = Math.min(width, x + r + 1);
      const sum = table[y1 * stride + x1] - table[y0 * stride + x1] - table[y1 * stride + x0] + table[y0 * stride + x0];
      out[y * width + x] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/**
 * Refine `mask` (0 to 1) against `guide` (brightness 0 to 1), both width × height. `radius` is the window half-size in
 * pixels; `epsilon` is how strong an edge must be before the mask follows it (smaller follows finer edges). Returns a
 * new mask clamped to 0 to 1, or null when the inputs don't match.
 */
export function guidedFilter(guide: Float32Array, mask: Float32Array, width: number, height: number, radius: number, epsilon: number): Float32Array | null {
  const count = width * height;
  if (!(width > 0 && height > 0) || guide.length !== count || mask.length !== count) return null;
  if (!(radius >= 1) || !(epsilon > 0)) return null;
  const r = Math.round(radius);
  const product = new Float32Array(count);
  const squares = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const g = guide[i], m = mask[i];
    if (!Number.isFinite(g) || !Number.isFinite(m)) return null;
    product[i] = g * m;
    squares[i] = g * g;
  }
  const meanGuide = boxMean(guide, width, height, r);
  const meanMask = boxMean(mask, width, height, r);
  const meanProduct = boxMean(product, width, height, r);
  const meanSquares = boxMean(squares, width, height, r);
  const a = new Float32Array(count);
  const b = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const variance = meanSquares[i] - meanGuide[i] * meanGuide[i];
    const covariance = meanProduct[i] - meanGuide[i] * meanMask[i];
    a[i] = covariance / (variance + epsilon);
    b[i] = meanMask[i] - a[i] * meanGuide[i];
  }
  const meanA = boxMean(a, width, height, r);
  const meanB = boxMean(b, width, height, r);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) out[i] = Math.min(1, Math.max(0, meanA[i] * guide[i] + meanB[i]));
  return out;
}

/**
 * The colour form of the guided filter (He, Sun and Tang, 2010, section 3.5): inside each window the mask is a
 * straight-line function of the photo's red, green and blue together, through each window's 3 × 3 colour covariance.
 * Two areas of the same brightness but different colour (a brown bird on green grass) still give the mask an edge,
 * which the brightness-only filter cannot see. `guide` is three planes (0 to 1), each width × height. Returns a new
 * mask clamped to 0 to 1, or null when the inputs don't match.
 */
export function guidedFilterColour(guide: readonly [Float32Array, Float32Array, Float32Array], mask: Float32Array, width: number, height: number,
  radius: number, epsilon: number): Float32Array | null {
  const count = width * height;
  if (!(width > 0 && height > 0) || mask.length !== count || guide.length !== 3 || guide.some((plane) => plane.length !== count)) return null;
  if (!(radius >= 1) || !(epsilon > 0)) return null;
  const r = Math.round(radius);
  const [R, G, B] = guide;
  for (let i = 0; i < count; i += 1) if (!Number.isFinite(R[i] + G[i] + B[i] + mask[i])) return null;
  const mean = (fill: (i: number) => number) => {
    const plane = new Float32Array(count);
    for (let i = 0; i < count; i += 1) plane[i] = fill(i);
    return boxMean(plane, width, height, r);
  };
  const mR = boxMean(R, width, height, r), mG = boxMean(G, width, height, r), mB = boxMean(B, width, height, r);
  const mP = boxMean(mask, width, height, r);
  const mRP = mean((i) => R[i] * mask[i]), mGP = mean((i) => G[i] * mask[i]), mBP = mean((i) => B[i] * mask[i]);
  const mRR = mean((i) => R[i] * R[i]), mRG = mean((i) => R[i] * G[i]), mRB = mean((i) => R[i] * B[i]);
  const mGG = mean((i) => G[i] * G[i]), mGB = mean((i) => G[i] * B[i]), mBB = mean((i) => B[i] * B[i]);
  const aR = new Float32Array(count), aG = new Float32Array(count), aB = new Float32Array(count), b = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const r0 = mR[i], g0 = mG[i], b0 = mB[i];
    // Window covariance of the colour (with epsilon on the diagonal) and of colour with mask.
    const srr = mRR[i] - r0 * r0 + epsilon, srg = mRG[i] - r0 * g0, srb = mRB[i] - r0 * b0;
    const sgg = mGG[i] - g0 * g0 + epsilon, sgb = mGB[i] - g0 * b0, sbb = mBB[i] - b0 * b0 + epsilon;
    const cr = mRP[i] - r0 * mP[i], cg = mGP[i] - g0 * mP[i], cb = mBP[i] - b0 * mP[i];
    // Inverse of the symmetric 3 × 3 matrix by cofactors.
    const i00 = sgg * sbb - sgb * sgb, i01 = srb * sgb - srg * sbb, i02 = srg * sgb - srb * sgg;
    const i11 = srr * sbb - srb * srb, i12 = srb * srg - srr * sgb, i22 = srr * sgg - srg * srg;
    const det = srr * i00 + srg * i01 + srb * i02;
    if (!(Math.abs(det) > 1e-18)) { aR[i] = 0; aG[i] = 0; aB[i] = 0; b[i] = mP[i]; continue; }
    aR[i] = (i00 * cr + i01 * cg + i02 * cb) / det;
    aG[i] = (i01 * cr + i11 * cg + i12 * cb) / det;
    aB[i] = (i02 * cr + i12 * cg + i22 * cb) / det;
    b[i] = mP[i] - aR[i] * r0 - aG[i] * g0 - aB[i] * b0;
  }
  const maR = boxMean(aR, width, height, r), maG = boxMean(aG, width, height, r), maB = boxMean(aB, width, height, r);
  const mb = boxMean(b, width, height, r);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) out[i] = Math.min(1, Math.max(0, maR[i] * R[i] + maG[i] * G[i] + maB[i] * B[i] + mb[i]));
  return out;
}

/**
 * Keep a refined mask only where the coarse one was unsure (strictly between `low` and `high`); everywhere else the
 * coarse value stays, so a refinement can move an edge but never punch holes in a sure inside or add a halo far out.
 */
export function bandLimit(coarse: Float32Array, refined: Float32Array, low: number, high: number): Float32Array {
  const out = new Float32Array(coarse.length);
  for (let i = 0; i < coarse.length; i += 1) out[i] = coarse[i] > low && coarse[i] < high ? refined[i] : coarse[i];
  return out;
}

/** Bilinear resample of a square model map (size × size) to width × height. */
export function resampleMap(map: Float32Array, size: number, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const fy = Math.min(size - 1.001, Math.max(0, ((y + 0.5) / height) * size - 0.5));
    const y0 = Math.floor(fy), ty = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = Math.min(size - 1.001, Math.max(0, ((x + 0.5) / width) * size - 0.5));
      const x0 = Math.floor(fx), tx = fx - x0;
      out[y * width + x] = (map[y0 * size + x0] * (1 - tx) + map[y0 * size + x0 + 1] * tx) * (1 - ty) +
        (map[(y0 + 1) * size + x0] * (1 - tx) + map[(y0 + 1) * size + x0 + 1] * tx) * ty;
    }
  }
  return out;
}
