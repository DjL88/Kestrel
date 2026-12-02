/** Classical selective colour. Match the visible hue, then take away chroma in linear light, not brightness. */
import { MIXER_BANDS, MIXER_CENTRES } from './curveMixer';
import { decodeEncoded, encodeLinear } from './photoEdits';

import type { ColourPop } from './maskTypes';

/** The hue centre in degrees; -1 is deliberate full monochrome. */
export const colourPopCentre = (pick: ColourPop): number =>
  pick === 'monochrome' ? -1 : MIXER_CENTRES[MIXER_BANDS.indexOf(pick)];

/** Adjust a single display-encoded sample in place. Works with 8-bit, 16-bit, or normalised float samples. */
export function colourPopAt(data: Uint8ClampedArray | Uint16Array | Float32Array, i: number, max: number, centre: number): void {
  const r = data[i], g = data[i + 1], b = data[i + 2];
  const high = Math.max(r, g, b), spread = high - Math.min(r, g, b);
  if (spread === 0) return;
  let keep = 0;
  if (centre >= 0) {
    const sector = high === r ? (g - b) / spread : high === g ? 2 + (b - r) / spread : 4 + (r - g) / spread;
    const hue = sector < 0 ? 360 + 60 * sector : 60 * sector;
    const delta = Math.abs(hue - centre);
    const distance = Math.min(delta, 360 - delta);
    if (distance <= 14) return;
    // A soft transition avoids a hard border through variants of the same colour.
    const t = Math.min(1, (distance - 14) / 13);
    keep = 1 - t * t * (3 - 2 * t);
  }
  const lr = decodeEncoded(r / max), lg = decodeEncoded(g / max), lb = decodeEncoded(b / max);
  const luma = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
  const round = max !== 1;
  const base = luma * (1 - keep);
  const red = max * encodeLinear(base + lr * keep);
  const green = keep ? max * encodeLinear(base + lg * keep) : red;
  const blue = keep ? max * encodeLinear(base + lb * keep) : red;
  data[i] = round ? Math.round(red) : red;
  data[i + 1] = round ? Math.round(green) : green;
  data[i + 2] = round ? Math.round(blue) : blue;
}
