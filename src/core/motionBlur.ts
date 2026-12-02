/** A directional shutter effect using present image samples only. Angle runs clockwise from horizontal. */
export interface MotionBlur {
  /** Percentage of maximum length. At 100 the streak spans 2% of the framed photo's long edge. */
  amount: number;
  /** An undirected axis, in degrees. */
  angle: number;
}
export function validMotionBlur(value: unknown): value is MotionBlur {
  if (!value || typeof value !== 'object') return false;
  const { amount, angle } = value as MotionBlur;
  return Number.isFinite(amount) && amount > 0 && amount <= 100
    && Number.isFinite(angle) && angle >= 0 && angle < 180;
}

const LINEAR = Float32Array.from({ length: 65536 }, (_, i) => {
  const s = i / 65535;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});
const encode = (v: number, max: number): number =>
  Math.round(max * Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
type Samples = Uint8ClampedArray | Uint16Array;
type Tap = { x: number; y: number; weight: number };

/** Integrate a uniform line with symmetric, subpixel taps. Reuse the geometry for every pixel. */
export function motionBlurKernel(blur: MotionBlur, longEdge: number): { taps: Tap[]; halo: number } {
  const radius = longEdge * blur.amount / 10000;
  const radians = blur.angle * Math.PI / 180;
  const dx = Math.abs(Math.cos(radians)) < 1e-10 ? 0 : radius * Math.cos(radians);
  const dy = Math.abs(Math.sin(radians)) < 1e-10 ? 0 : radius * Math.sin(radians);
  const half = Math.max(1, Math.min(8, Math.ceil(radius)));
  const weights = new Map<string, Tap>();
  const include = (x: number, y: number, weight: number) => {
    if (weight <= 0) return;
    const key = x + ':' + y;
    const old = weights.get(key);
    if (old) old.weight += weight;
    else weights.set(key, { x, y, weight });
  };
  for (let i = -half; i <= half; i++) {
    const x = dx * i / half, y = dy * i / half;
    const sx = Math.floor(x), sy = Math.floor(y), fx = x - sx, fy = y - sy;
    // The first and last samples represent only half an interval.
    const w = Math.abs(i) === half ? 0.5 : 1;
    include(sx, sy, w * (1 - fx) * (1 - fy));
    include(sx + 1, sy, w * fx * (1 - fy));
    include(sx, sy + 1, w * (1 - fx) * fy);
    include(sx + 1, sy + 1, w * fx * fy);
  }
  return { taps: [...weights.values()], halo: Math.ceil(Math.abs(dy)) };
}

/** Read an immutable neighbourhood. Each source vertex is weighted by its mask coverage instead of mixing
 * unprotected/zero-coverage foreground into a selected background. The caller separately blends the destination
 * by its own coverage. A row band includes all halo rows, so its interior is identical to a whole render. */
export function motionBlurPixel(source: Samples, width: number, height: number, p: number, coverage: Float32Array,
  taps: readonly Tap[], target: Samples, targetIndex = 0): void {
  const stride = source instanceof Uint16Array ? 3 : 4;
  const max = stride === 3 ? 65535 : 255;
  const factor = stride === 3 ? 1 : 257;
  const x = p % width, y = Math.floor(p / width);
  let r = 0, g = 0, b = 0, total = 0;
  for (const tap of taps) {
    const sx = x + tap.x, sy = y + tap.y;
    if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
    const q = sy * width + sx;
    const weight = tap.weight * coverage[q] * (stride === 4 ? source[q * 4 + 3] / 255 : 1);
    if (weight <= 0) continue;
    const j = q * stride;
    r += weight * LINEAR[source[j] * factor];
    g += weight * LINEAR[source[j + 1] * factor];
    b += weight * LINEAR[source[j + 2] * factor];
    total += weight;
  }
  target[targetIndex] = total > 0 ? encode(r / total, max) : source[p * stride];
  target[targetIndex + 1] = total > 0 ? encode(g / total, max) : source[p * stride + 1];
  target[targetIndex + 2] = total > 0 ? encode(b / total, max) : source[p * stride + 2];
}
