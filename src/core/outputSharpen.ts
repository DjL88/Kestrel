/**
 * Output sharpening for a picture that has been made smaller for a screen (an Instagram post is 1,080 pixels wide; the
 * photo it came from is five to eight times that). Shrinking averages neighbouring pixels, so fine detail (feather barbs,
 * an eye's catch-light) comes out a little softer than it looked at full size. This puts that crispness back, on the
 * finished pixels, as the last step before the file is written.
 *
 * It only ever uses the picture's own pixels:
 *  - the change is measured on lightness, against a very small blur (one pixel either side), and added equally to red,
 *    green and blue, so colours keep their hue;
 *  - differences as small as noise or compression grain are left alone (the same soft threshold Texture and Clarity use);
 *  - a pixel may pass its neighbours' brightest or darkest value by only a small share of their range, so an edge gets
 *    steeper without a bright or dark line beside it (no halo);
 *  - it never makes a new clipped value: a channel below white (or above black) is held one level short of it, and a
 *    channel already at white or black is left alone, so highlight detail is never sharpened away;
 *  - it is deterministic: the same picture and amount always give the same bytes.
 *
 * Shared by the 8-bit canvas export and the 16-bit export (`stride` samples per pixel, values 0 to `max`).
 */

/** The standard amount for a screen-size export. 0 is off; 1 is the most this module applies. */
export const SCREEN_SHARPEN = 0.55;

/** How strongly the lightness difference is added at amount 1. */
const GAIN = 1.6;
/** Differences below about this (0 to 1) are treated as noise and fade out. */
const CORE = 0.006;
/** A pixel may pass its 3 by 3 neighbours' range by this share of that range. */
const OVERSHOOT = 0.12;

const core = (band: number) => band * band * band / (band * band + CORE * CORE);

export function validOutputSharpen(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

/**
 * Sharpen `pixels` in place inside `area` (the whole picture when absent). Pixels outside the area are neither read as
 * neighbours' targets nor changed, so a border round the picture stays exactly as drawn.
 */
export function sharpenForScreen(
  pixels: Uint8ClampedArray | Uint16Array, width: number, height: number, stride: 3 | 4, max: 255 | 65535, amount: number,
  area?: { x: number; y: number; width: number; height: number },
): void {
  if (!validOutputSharpen(amount) || amount === 0) return;
  const x0 = Math.max(0, Math.floor(area?.x ?? 0)), y0 = Math.max(0, Math.floor(area?.y ?? 0));
  const x1 = Math.min(width, Math.ceil(area ? area.x + area.width : width)), y1 = Math.min(height, Math.ceil(area ? area.y + area.height : height));
  const w = x1 - x0, h = y1 - y0;
  if (w < 3 || h < 3 || pixels.length < width * height * stride) return;

  // Lightness of the area, 0 to 1 on display values.
  const luma = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    let j = ((y0 + y) * width + x0) * stride;
    const row = y * w;
    for (let x = 0; x < w; x += 1, j += stride) luma[row + x] = (0.2126 * pixels[j] + 0.7152 * pixels[j + 1] + 0.0722 * pixels[j + 2]) / max;
  }
  // A 1-2-1 blur each way (edges repeat their own pixel), and the brightest and darkest of each 3 by 3 neighbourhood.
  const across = new Float32Array(w * h), rowLow = new Float32Array(w * h), rowHigh = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const a = luma[row + (x > 0 ? x - 1 : 0)], b = luma[row + x], c = luma[row + (x + 1 < w ? x + 1 : x)];
      across[row + x] = (a + 2 * b + c) / 4;
      rowLow[row + x] = Math.min(a, b, c);
      rowHigh[row + x] = Math.max(a, b, c);
    }
  }
  const strength = amount * GAIN;
  for (let y = 0; y < h; y += 1) {
    const up = (y > 0 ? y - 1 : 0) * w, row = y * w, down = (y + 1 < h ? y + 1 : y) * w;
    let j = ((y0 + y) * width + x0) * stride;
    for (let x = 0; x < w; x += 1, j += stride) {
      const l = luma[row + x];
      const blur = (across[up + x] + 2 * across[row + x] + across[down + x]) / 4;
      const low = Math.min(rowLow[up + x], rowLow[row + x], rowLow[down + x]);
      const high = Math.max(rowHigh[up + x], rowHigh[row + x], rowHigh[down + x]);
      const room = (high - low) * OVERSHOOT;
      const target = Math.min(high + room, Math.max(low - room, l + strength * core(l - blur)));
      let add = (target - l) * max;
      if (add === 0) continue;
      // Highlight- and shadow-safe: a channel below white is never pushed to white, nor one above black to black, so
      // sharpening makes no new clipped pixels (a channel already clipped stays exactly as it was).
      const hi = Math.max(pixels[j], pixels[j + 1], pixels[j + 2]);
      const lo = Math.min(pixels[j], pixels[j + 1], pixels[j + 2]);
      if (add > 0) add = hi >= max ? 0 : Math.min(add, max - 1 - hi);
      else add = lo <= 0 ? 0 : Math.max(add, 1 - lo);
      if (add === 0) continue;
      for (let c = 0; c < 3; c += 1) {
        const value = Math.round(pixels[j + c] + add);
        pixels[j + c] = value < 0 ? 0 : value > max ? max : value;
      }
    }
  }
}
