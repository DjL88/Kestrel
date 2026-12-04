/**
 * Glow (Orton-style soft glow, effects B2): the bright parts of the photo, blurred and screened back over it, so light
 * areas bloom softly while shadows keep their detail. A creative finishing edit, never a correction.
 *
 * It runs on the 16-bit picture after tone, detail and masks and before vignette and grain (master16.ts,
 * finishAfterToneRgb16), so the fit preview and the export use the same maths. The blur radius is a share of the
 * framed photo's long edge, so a small preview and a full-size export glow alike (parity: glow.test.ts).
 */
import { blurInterleaved } from './finishing';

/** amount: 0 (none) to 1; size: 0 (tight) to 1 (wide), as a share of GLOW_RADIUS_MIN..MAX of the long edge. */
export interface Glow { amount: number; size: number }

const unit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
export const validGlow = (value: unknown): value is Glow => typeof value === 'object' && value !== null && !Array.isArray(value)
  && Object.keys(value).every((k) => k === 'amount' || k === 'size')
  && unit((value as Glow).amount) && unit((value as Glow).size);
export const hasGlow = (value: unknown): value is Glow => validGlow(value) && value.amount > 0;

/** Blur radius at size 0 and 1, as a share of the long edge. */
export const GLOW_RADIUS_MIN = 0.004;
export const GLOW_RADIUS_MAX = 0.03;
/** Display value where highlights start to feed the glow; it is full by white. */
const GLOW_THRESHOLD = 0.45;
/** Default size when the glow is first switched on. */
export const DEFAULT_GLOW_SIZE = 0.4;

export const glowRadius = (glow: Glow, longEdge: number) => Math.max(0.5, (GLOW_RADIUS_MIN + (GLOW_RADIUS_MAX - GLOW_RADIUS_MIN) * glow.size) * longEdge);

/** Display-encoded 16-bit RGB, changed in place. `longEdge` is the framed photo's long edge in this picture's pixels. */
export function applyGlowRgb16(data: Uint16Array, width: number, height: number, glow: unknown, longEdge = Math.max(width, height)): void {
  if (!hasGlow(glow) || width <= 0 || height <= 0) return;
  const n = width * height;
  const bright = new Uint16Array(n * 3);
  for (let p = 0, i = 0; p < n; p += 1, i += 3) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 65535;
    const t = Math.min(1, Math.max(0, (luma - GLOW_THRESHOLD) / (1 - GLOW_THRESHOLD)));
    const w = t * t * (3 - 2 * t);
    bright[i] = Math.round(r * w); bright[i + 1] = Math.round(g * w); bright[i + 2] = Math.round(b * w);
  }
  const halo = blurInterleaved(bright, width, height, 3, glowRadius(glow, longEdge));
  const amount = glow.amount;
  for (let i = 0; i < n * 3; i += 1) {
    const base = data[i] / 65535, light = (amount * halo[i]) / 65535;
    data[i] = Math.round((1 - (1 - base) * (1 - light)) * 65535); // screen
  }
}
