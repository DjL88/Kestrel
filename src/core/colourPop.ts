/** Classical selective colour. Match the visible hue, then take away chroma in linear light, not brightness. */
import { MIXER_BANDS, MIXER_CENTRES } from './curveMixer';
import { decodeEncoded, encodeLinear } from './photoEdits';

import { COLOUR_POP_WIDTH, validColourPop, type Mask } from './maskTypes';

/** The hue centre in degrees; -1 is deliberate full monochrome. */
export function colourPopCentre(mask: Pick<Mask, 'colourPop' | 'colourPopSample'>): number | undefined {
  const pick = mask.colourPop;
  if (!validColourPop(pick)) return undefined;
  if (pick === 'monochrome') return -1;
  if (pick !== 'sampled') return MIXER_CENTRES[MIXER_BANDS.indexOf(pick)];
  const hue = mask.colourPopSample;
  return typeof hue === 'number' && hue >= 0 && hue < 360 ? hue : undefined;
}

function rgbHue(r: number, g: number, b: number, high: number, spread: number): number {
  const sector = high === r ? (g - b) / spread : high === g ? 2 + (b - r) / spread : 4 + (r - g) / spread;
  return sector < 0 ? 360 + 60 * sector : 60 * sector;
}

/** Select a hue from a visible 8-bit RGBA pixel, in picture fractions. Grey, near-grey, black and transparent pixels
 * cannot supply a usable sample. This intentionally uses the same encoded hue formula as the exact render. */
export function sampleColourPop(picture: { data: ArrayLike<number>; width: number; height: number }, x: number, y: number): number | null {
  const { data, width, height } = picture;
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1 && width > 0 && height > 0 && data.length === width * height * 4)) return null;
  const i = (Math.min(height - 1, Math.floor(y * height)) * width + Math.min(width - 1, Math.floor(x * width))) * 4;
  const r = data[i], g = data[i + 1], b = data[i + 2];
  const high = Math.max(r, g, b), spread = high - Math.min(r, g, b);
  if (data[i + 3] < 128 || spread < 12) return null;
  return Math.round(rgbHue(r, g, b, high, spread)) % 360;
}

/** Adjust a single display-encoded sample in place. Works with 8-bit, 16-bit, or normalised float samples. */
export function colourPopAt(data: Uint8ClampedArray | Uint16Array | Float32Array, i: number, max: number, centre: number, width = Number(COLOUR_POP_WIDTH.normal)): void {
  const r = data[i], g = data[i + 1], b = data[i + 2];
  const high = Math.max(r, g, b), spread = high - Math.min(r, g, b);
  if (spread === 0) return;
  let keep = 0;
  if (centre >= 0) {
    const hue = rgbHue(r, g, b, high, spread);
    const delta = Math.abs(hue - centre);
    const distance = Math.min(delta, 360 - delta);
    if (distance <= width) return;
    // A soft transition avoids a hard border through variants of the same colour.
    const t = Math.min(1, (distance - width) / 13);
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
