/**
 * Keyboard mapping for the V3 screens, as pure functions so the keys are tested without a browser.
 *
 * Choose: P keep, X reject, U unflag, 1-5 stars, 0 no stars, arrows move, Home/End, PageUp/PageDown, Space or Enter
 * opens large, Escape closes large, B shows or groups a burst, + and - zoom the large view.
 * Edit best: left/right arrows move between picks, hold \ to see before, M shows the mask, + and - zoom, 0 fits,
 * Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl+Y redo.
 */

export interface KeyInput {
  key: string;
  /** The physical key ('Digit1', 'Numpad1'), so star keys work where the top row needs Shift for digits (AZERTY). */
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

export interface KeyContext {
  /** Focus is in a text field, a select or a slider (they own their own keys). */
  inField: boolean;
  /** Focus is on a button or link (Space and Enter press it). */
  onButton: boolean;
}

export type ChooseAction =
  | { type: 'decision'; value: 'keep' | 'reject' | null }
  | { type: 'rating'; value: number }
  | { type: 'move'; dx: number; dy: number }
  | { type: 'first' }
  | { type: 'last' }
  | { type: 'page'; direction: 1 | -1 }
  | { type: 'toggleLarge' }
  | { type: 'closeLarge' }
  | { type: 'toggleBurst' }
  | { type: 'zoom'; direction: 1 | -1 }
  | { type: 'focusCheck' }
  | { type: 'openEdit' }
  | { type: 'selectAll' }
  | { type: 'search' };

/**
 * Choose's keys (spec P4): P or F keep (V3 and V2 habits), X set aside, U undecided, 1-5 and 0 stars by the physical
 * key, arrows/Home/End/PageUp/PageDown move, Space the large view, Z focus at 100%, B a burst, Enter opens a pick in
 * Edit, Ctrl/Cmd+A selects every photo the filter shows, Ctrl/Cmd+F goes to Search, Escape closes. Undo and Redo
 * (Ctrl/Cmd+Z) and N / Shift+N (next or previous photo to review) are shell commands Choose registers (input/commands.ts). The engine's word for "set aside" is 'reject'.
 */
export function chooseKeyAction(event: KeyInput, context: KeyContext): ChooseAction | null {
  if (context.inField) return null;
  const mod = Boolean(event.ctrlKey || event.metaKey);
  if (mod && !event.altKey && !event.shiftKey && (event.code === 'KeyA' || event.key.toLowerCase() === 'a')) return { type: 'selectAll' };
  if (mod && !event.altKey && !event.shiftKey && (event.code === 'KeyF' || event.key.toLowerCase() === 'f')) return { type: 'search' };
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const key = event.key;
  if (key === 'Escape') return { type: 'closeLarge' };
  if (key === ' ' || key === 'Spacebar') return context.onButton ? null : { type: 'toggleLarge' };
  if (key === 'Enter') return context.onButton ? null : { type: 'openEdit' };
  switch (key.length === 1 ? key.toLowerCase() : key) {
    case 'p': case 'f': return { type: 'decision', value: 'keep' };
    case 'x': return { type: 'decision', value: 'reject' };
    case 'u': return { type: 'decision', value: null };
    case 'b': return { type: 'toggleBurst' };
    case 'z': return { type: 'focusCheck' };
    case '+': case '=': return { type: 'zoom', direction: 1 };
    case '-': case '_': return { type: 'zoom', direction: -1 };
    case 'ArrowLeft': return { type: 'move', dx: -1, dy: 0 };
    case 'ArrowRight': return { type: 'move', dx: 1, dy: 0 };
    case 'ArrowUp': return { type: 'move', dx: 0, dy: -1 };
    case 'ArrowDown': return { type: 'move', dx: 0, dy: 1 };
    case 'Home': return { type: 'first' };
    case 'End': return { type: 'last' };
    case 'PageUp': return { type: 'page', direction: -1 };
    case 'PageDown': return { type: 'page', direction: 1 };
    default: break;
  }
  // Stars: the digit typed (with or without Shift, as AZERTY needs Shift for top-row digits), or the physical digit key.
  if (/^[0-5]$/.test(key)) return { type: 'rating', value: Number(key) };
  const physical = /^(?:Digit|Numpad)([0-5])$/.exec(event.code ?? '');
  if (physical) return { type: 'rating', value: Number(physical[1]) };
  return null;
}

/** The new selected index after a move, kept inside the list. -1 (nothing selected) starts at the first photo. */
export function moveSelection(index: number, action: ChooseAction, columns: number, count: number, pageRows: number): number {
  if (count <= 0) return -1;
  const cols = Math.max(1, columns);
  const last = count - 1;
  if (index < 0) return action.type === 'last' ? last : 0;
  switch (action.type) {
    case 'move': return Math.max(0, Math.min(last, index + action.dx + action.dy * cols));
    case 'first': return 0;
    case 'last': return last;
    case 'page': return Math.max(0, Math.min(last, index + action.direction * Math.max(1, pageRows) * cols));
    default: return Math.min(index, last);
  }
}

export type EditAction =
  | { type: 'previous' }
  | { type: 'next' }
  | { type: 'beforeDown' }
  | { type: 'toggleMask' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'zoomIn' }
  | { type: 'zoomOut' }
  | { type: 'zoomFit' };

export function editKeyAction(event: KeyInput, context: KeyContext): EditAction | null {
  const mod = Boolean(event.ctrlKey || event.metaKey);
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (mod && !event.altKey) {
    if (key === 'z') return event.shiftKey ? { type: 'redo' } : { type: 'undo' };
    if (key === 'y') return { type: 'redo' };
    return null;
  }
  if (context.inField || event.altKey) return null;
  if (key === '\\') return { type: 'beforeDown' };
  if (key === 'm') return { type: 'toggleMask' };
  if (key === '+' || key === '=') return { type: 'zoomIn' };
  if (key === '-' || key === '_') return { type: 'zoomOut' };
  if (key === '0') return { type: 'zoomFit' };
  if (key === 'ArrowLeft') return { type: 'previous' };
  if (key === 'ArrowRight') return { type: 'next' };
  return null;
}

/** Whether a key release ends a press-and-hold of the before view. */
export const isBeforeKey = (key: string) => key === '\\';
