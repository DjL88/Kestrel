/**
 * Share › Watermark › "Remove plain background": a logo scanned or saved on a plain white (or any one-colour) ground
 * becomes a mark with a see-through ground. Only the ground connected to the picture's edges is cleared (a flood from
 * the edges), so white inside the logo stays; edges are softened over a short band so they are not jagged.
 *
 * It never guesses: when the four corners do not agree on one colour, nothing is changed and `cleared` is 0, so the
 * caller can say "No plain background found". Works on the full-size pixels (no downsampling). Pure: unit-tested in
 * markBackground.test.ts.
 */

export interface KnockoutResult {
  /** The share of pixels made see-through, 0..1. 0 means nothing was found (the input is unchanged). */
  cleared: number;
  /** The ground colour found, or null when the corners disagree. */
  ground: [number, number, number] | null;
}

/**
 * Clear the plain background of RGBA pixels in place. `tolerance` is how far (0..255, per channel distance) a pixel may
 * be from the ground and still count as ground; pixels up to twice that far are made partly see-through.
 */
export function clearPlainBackground(data: Uint8ClampedArray, width: number, height: number, tolerance = 24): KnockoutResult {
  const w = Math.floor(width), h = Math.floor(height);
  if (!(w > 0 && h > 0) || data.length < w * h * 4) return { cleared: 0, ground: null };
  const px = (x: number, y: number) => (y * w + x) * 4;
  const corners = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)];
  // Corners already see-through: there is no ground to clear.
  if (corners.every((i) => data[i + 3] < 16)) return { cleared: 0, ground: null };
  const g: [number, number, number] = [0, 1, 2].map((c) => Math.round(corners.reduce((s, i) => s + data[i + c], 0) / 4)) as [number, number, number];
  const dist = (i: number) => Math.max(Math.abs(data[i] - g[0]), Math.abs(data[i + 1] - g[1]), Math.abs(data[i + 2] - g[2]));
  if (corners.some((i) => dist(i) > tolerance || data[i + 3] < 200)) return { cleared: 0, ground: null };
  const soft = tolerance * 2;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (x: number, y: number) => { const k = y * w + x; if (!seen[k]) { seen[k] = 1; stack.push(k); } };
  for (let x = 0; x < w; x += 1) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y += 1) { push(0, y); push(w - 1, y); }
  let cleared = 0;
  while (stack.length) {
    const k = stack.pop()!;
    const i = k * 4;
    const d = dist(i);
    if (d > soft) continue;
    if (d <= tolerance) {
      data[i + 3] = 0;
      cleared += 1;
      const x = k % w, y = (k - x) / w;
      if (x > 0) push(x - 1, y);
      if (x < w - 1) push(x + 1, y);
      if (y > 0) push(x, y - 1);
      if (y < h - 1) push(x, y + 1);
    } else {
      // The edge band: partly see-through, more so the nearer it is to the ground's colour.
      data[i + 3] = Math.round(data[i + 3] * ((d - tolerance) / (soft - tolerance)));
    }
  }
  return { cleared: cleared / (w * h), ground: g };
}
