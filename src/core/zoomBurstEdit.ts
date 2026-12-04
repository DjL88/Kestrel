/**
 * Zoom burst (effects B3): streaks out from the frame centre, as if the lens were zoomed during the exposure. The
 * centre stays sharp and the streaks lengthen toward the edges. It reuses the radial blur of the effects module
 * (src/core/effects/zoomBurst.ts) on the 16-bit picture after glow and before vignette and grain (master16.ts,
 * finishAfterToneRgb16), so the fit preview and the export use the same maths. Streak length is a share of the
 * picture's size, so a small preview and a full-size export streak alike (parity: effectsParity.test.ts).
 */
import { radialBlur, zoomMinScale } from './effects/zoomBurst';

/** amount: 0 (none) to 1. */
export interface ZoomBurst { amount: number }

export const validZoomBurst = (value: unknown): value is ZoomBurst => typeof value === 'object' && value !== null && !Array.isArray(value)
  && Object.keys(value).every((k) => k === 'amount')
  && typeof (value as ZoomBurst).amount === 'number' && Number.isFinite((value as ZoomBurst).amount)
  && (value as ZoomBurst).amount >= 0 && (value as ZoomBurst).amount <= 1;
export const hasZoomBurst = (value: unknown): value is ZoomBurst => validZoomBurst(value) && value.amount > 0;

/** Display-encoded 16-bit RGB, changed in place. */
export function applyZoomBurstRgb16(data: Uint16Array, width: number, height: number, burst: unknown): void {
  if (!hasZoomBurst(burst) || width <= 0 || height <= 0) return;
  const n = width * height;
  const minScale = zoomMinScale(burst.amount * 100);
  const channel = new Float32Array(n);
  for (let c = 0; c < 3; c += 1) {
    for (let p = 0, i = c; p < n; p += 1, i += 3) channel[p] = data[i];
    const out = radialBlur(channel, width, height, width / 2, height / 2, minScale);
    for (let p = 0, i = c; p < n; p += 1, i += 3) data[i] = Math.round(Math.min(65535, Math.max(0, out[p])));
  }
}
