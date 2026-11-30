/**
 * Colour check: is the photo's colour right? Three plain checks on the edited preview, each passed or flagged in a
 * few words: white balance (do the probably-grey areas lean a colour), clipped colour (strong colours flattened at
 * the edge of the range, so detail is lost), and colour strength (colours stronger than nature usually is).
 * Classical maths only. A flag is a prompt to look, never a verdict: the light may really have been warm.
 */
import { SRGB_TO_LINEAR, linearToOklab } from '../develop/colour';
import type { PhotoLook } from './look';

export interface ColourCheckItem { id: 'balance' | 'clipped' | 'strength'; ok: boolean; title: string; detail: string }

const CLIPPED_SHARE = 0.005, STRONG_CHROMA = 0.24, STRONG_SHARE = 0.02;

export function colourCheck(rgba: { data: Uint8ClampedArray; width: number; height: number }, look: PhotoLook, blueShare: number): ColourCheckItem[] {
  const { data } = rgba;
  const n = data.length / 4;
  let clipped = 0, strong = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max >= 254 && max - min > 110) clipped += 1;
    const [, a, bb] = linearToOklab(SRGB_TO_LINEAR[r], SRGB_TO_LINEAR[g], SRGB_TO_LINEAR[b]);
    if (Math.hypot(a, bb) > STRONG_CHROMA) strong += 1;
  }
  const out: ColourCheckItem[] = [];
  const cast = look.neutralCast;
  const cool = cast.b < 0;
  const leans = cast.share > 0.05 && Math.abs(cast.b) > (cool ? 0.015 : 0.025) && !(cool && blueShare > 0.25);
  const tint = cast.share > 0.05 && Math.abs(cast.a) > 0.02;
  out.push(leans || tint
    ? { id: 'balance', ok: false, title: `Leans ${leans ? (cool ? 'blue' : 'yellow') : cast.a > 0 ? 'magenta' : 'green'}`, detail: 'Grey and white areas are not neutral. Fine if the light really was like that; Temperature or Tint corrects it.' }
    : { id: 'balance', ok: true, title: 'White balance looks neutral', detail: cast.share > 0.05 ? 'Grey and white areas are close to neutral.' : 'Few grey areas to judge by, so this is a light check.' });
  out.push(clipped / n > CLIPPED_SHARE
    ? { id: 'clipped', ok: false, title: 'Some strong colours are clipped', detail: `${(100 * clipped / n).toFixed(1)}% of the picture is at the edge of the colour range, so detail there is flat. Lower Saturation, Vibrance or Exposure.` }
    : { id: 'clipped', ok: true, title: 'No clipped colours', detail: 'Strong colours keep their detail.' });
  out.push(strong / n > STRONG_SHARE
    ? { id: 'strength', ok: false, title: 'Colours may look too strong', detail: `${Math.round(100 * strong / n)}% of the picture is more vivid than nature usually is. Lower Saturation if it looks unreal.` }
    : { id: 'strength', ok: true, title: 'Colour strength looks natural', detail: 'Nothing is more vivid than it plausibly was.' });
  return out;
}
