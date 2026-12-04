/** Zoom burst pixel work (see zoomBurstEdit.ts for why it is a separate file). */
import { radialBlur, zoomMinScale } from './effects/zoomBurst';
import { hasZoomBurst } from './zoomBurstEdit';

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
