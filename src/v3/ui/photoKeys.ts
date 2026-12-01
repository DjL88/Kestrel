/**
 * Edit's own keys, as pure rules (unit-tested in photoKeys.test.ts). Keys that are commands in the shell's one registry
 * (input/commands.ts: ← → photo, \ before, Z fit or 100%, + − zoom, E zoom to eye, G picks, Esc back, Mod+Z undo) are NOT read here:
 * Edit registers those commands, so the keyboard, macro pads, dials and controllers all reach them the same way. This
 * file reads only the rest:
 *
 * | Key | Action |
 * |---|---|
 * | ↑ / ↓ | previous / next pick |
 * (+ and − typed as characters, Shift+= or the number pad, are the registry's zoom commands too: V2's `eventChord` reads them.)
 * | 0 | fit |
 * | 1 / 2 | 100% / 200% (the canvas's one-press zooms) |
 * | C | compare line on or off |
 * | M | marks on the photo off (checks, Share shapes) |
 * | H | histogram |
 * | F6 | filmstrip of the picks |
 * | D | 100% on the subject |
 * | R | the Frame tab |
 * | O | grid over the photo: off, thirds, 3×3, 4×4 |
 * | F | full screen (Esc or F again leaves) |
 * | Shift+F | Focus: hide the panels, keep the photo |
 * | Mod+' | make a copy to edit differently |
 * | Alt+1…5 (`event.code`) | Auto, Adjust, Masks, Frame, More |
 * | Mod+Shift+C / Mod+Shift+V | copy this photo's edit / paste it onto this photo |
 * | Space held | pan with a drag even while a tool would paint |
 *
 * Ignored while typing in a field or on a slider; Space and Enter on a focused button are left to the button (V2's
 * `keyAlreadyHandled`). Digits read `event.code`, so AZERTY keyboards work.
 */
import { eventChord, keyAlreadyHandled } from '../../v2/ui/commands/keymap';
import { V3_COMMANDS, chordsFor } from './input/commands';
import type { KeyContext, KeyInput } from './keys';

export type EditTab = 'auto' | 'adjust' | 'masks' | 'frame' | 'more';
export const EDIT_TABS: readonly EditTab[] = ['auto', 'adjust', 'masks', 'frame', 'more'];

export type PhotoKeyAction =
  | { type: 'previous' }
  | { type: 'next' }
  | { type: 'zoomFit' }
  | { type: 'zoomIn' }
  | { type: 'zoomOut' }
  | { type: 'zoomPercent'; fraction: number }
  | { type: 'zoomSubject' }
  | { type: 'compare' }
  | { type: 'marksOff' }
  | { type: 'histogram' }
  | { type: 'filmstrip' }
  | { type: 'tab'; tab: EditTab }
  | { type: 'copyEdit' }
  | { type: 'pasteEdit' }
  | { type: 'grid' }
  | { type: 'fullScreen' }
  | { type: 'focusMode' }
  | { type: 'makeCopy' }
  | { type: 'panHold'; on: boolean };

/** A key the shell's registry already owns (so it is never read twice). */
export function isShellChord(event: KeyInput, isMac: boolean): boolean {
  const chord = eventChord({ key: event.key, code: event.code ?? '', ctrlKey: !!event.ctrlKey, metaKey: !!event.metaKey, altKey: !!event.altKey, shiftKey: !!event.shiftKey } as never, isMac);
  if (!chord) return false;
  return V3_COMMANDS.some((command) => chordsFor(command.id, isMac).includes(chord));
}

export function photoKeyAction(event: KeyInput & { type?: string; repeat?: boolean }, context: KeyContext, isMac: boolean, target?: unknown): PhotoKeyAction | null {
  const up = event.type === 'keyup';
  const code = event.code ?? '';
  const mod = isMac ? Boolean(event.metaKey) : Boolean(event.ctrlKey);
  if (context.inField) return null;
  if (event.key === ' ' || code === 'Space') {
    if (event.ctrlKey || event.metaKey || event.altKey) return null;
    if (!up && keyAlreadyHandled(target as never, { key: ' ', ctrlKey: false, metaKey: false, altKey: false })) return null;
    if (!up && context.onButton) return null;
    return event.repeat ? null : { type: 'panHold', on: !up };
  }
  if (up) return null;
  // Copy and paste the edit: Mod+Shift+C / V.
  if (mod && event.shiftKey && !event.altKey) {
    if (code === 'KeyC') return { type: 'copyEdit' };
    if (code === 'KeyV') return { type: 'pasteEdit' };
    return null;
  }
  // Mod+' makes a copy to edit differently (as in other editors' virtual copies).
  if (mod && !event.shiftKey && !event.altKey && (code === 'Quote' || event.key === "'")) return { type: 'makeCopy' };
  // Alt+1..5 for the tabs (by the physical key, so Option on a Mac and AZERTY both work).
  if (event.altKey && !mod && !event.shiftKey) {
    const digit = /^(?:Digit|Numpad)([1-5])$/.exec(code);
    return digit ? { type: 'tab', tab: EDIT_TABS[Number(digit[1]) - 1] } : null;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (isShellChord(event, isMac)) return null;
  if (event.key === 'F6' || code === 'F6') return { type: 'filmstrip' };
  if (event.shiftKey) return code === 'KeyF' || (!code && event.key === 'F') ? { type: 'focusMode' } : null;
  switch (code || event.key) {
    case 'ArrowUp': return { type: 'previous' };
    case 'ArrowDown': return { type: 'next' };
    case 'Digit0': case 'Numpad0': return { type: 'zoomFit' };
    case 'Digit1': case 'Numpad1': return { type: 'zoomPercent', fraction: 1 };
    case 'Digit2': case 'Numpad2': return { type: 'zoomPercent', fraction: 2 };
    case 'KeyC': return { type: 'compare' };
    case 'KeyM': return { type: 'marksOff' };
    case 'KeyH': return { type: 'histogram' };
    case 'KeyD': return { type: 'zoomSubject' };
    case 'KeyR': return { type: 'tab', tab: 'frame' };
    case 'KeyO': return { type: 'grid' };
    case 'KeyF': return { type: 'fullScreen' };
    default: break;
  }
  // No physical code (a synthetic key from a device): the character.
  if (!code) {
    if (event.key === '0') return { type: 'zoomFit' };
    if (event.key === 'c' || event.key === 'C') return { type: 'compare' };
    if (event.key === 'm' || event.key === 'M') return { type: 'marksOff' };
    if (event.key === 'h' || event.key === 'H') return { type: 'histogram' };
    if (event.key === 'o' || event.key === 'O') return { type: 'grid' };
    if (event.key === 'f') return { type: 'fullScreen' };
  }
  return null;
}
