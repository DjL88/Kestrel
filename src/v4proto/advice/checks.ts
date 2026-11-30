/**
 * The built-in checks on Photo: focus, light and colour, each one line, measured from the picture as it now looks.
 * Nothing to switch on. A check that has something to show on the picture names the overlay that shows it.
 * Unknown stays unknown: with no clear subject, focus says so rather than guessing.
 */
import type { ColourCheckItem } from './colourCheck';
import type { PhotoLook } from './look';

export type CheckState = 'ok' | 'warn' | 'unknown';
export type CheckShow = 'focus' | 'clipping' | null;
export interface PhotoCheck { id: string; area: 'Focus' | 'Light' | 'Colour'; state: CheckState; title: string; detail: string | null; show: CheckShow }

/** One short line under a colour warning; the full reason stays with the suggestion that fixes it. */
const COLOUR_HINT: Record<ColourCheckItem['id'], string> = { balance: 'Fine if the light was like that.', clipped: 'Lower Saturation or Exposure.', strength: 'Lower Vibrance or Saturation.' };

const pct = (v: number) => (v > 0 && v < 0.01 ? 'under 1%' : `${Math.round(v * 100)}%`);

export function photoChecks(input: { subjectSharpness: number | null; look: PhotoLook; colour: readonly ColourCheckItem[] }): PhotoCheck[] {
  const { look } = input;
  const out: PhotoCheck[] = [];
  const s = input.subjectSharpness;
  out.push(s === null
    ? { id: 'focus', area: 'Focus', state: 'unknown', title: 'No clear subject to judge', detail: 'The dashed squares show the sharpest areas.', show: 'focus' }
    : s >= 0.5
      ? { id: 'focus', area: 'Focus', state: 'ok', title: 'Subject is sharp', detail: null, show: 'focus' }
      : { id: 'focus', area: 'Focus', state: 'warn', title: 'Subject may be soft', detail: 'Other parts of the picture are sharper. Editing cannot fix this.', show: 'focus' });
  const hi = look.clippedHighlights, lo = look.clippedShadows;
  if (hi > 0.02) out.push({ id: 'highlights', area: 'Light', state: 'warn', title: `Bright areas lost (${pct(hi)})`, detail: 'Try Highlights or Exposure down.', show: 'clipping' });
  if (lo > 0.05) out.push({ id: 'shadows', area: 'Light', state: 'warn', title: `Dark areas lost (${pct(lo)})`, detail: 'Try Shadows up.', show: 'clipping' });
  if (hi <= 0.02 && lo <= 0.05) out.push({ id: 'light', area: 'Light', state: 'ok', title: 'Detail in brights and darks', detail: null, show: 'clipping' });
  for (const c of input.colour) out.push({ id: `colour-${c.id}`, area: 'Colour', state: c.ok ? 'ok' : 'warn', title: c.title, detail: c.ok ? null : COLOUR_HINT[c.id], show: c.id === 'clipped' && !c.ok ? 'clipping' : null });
  return out;
}
