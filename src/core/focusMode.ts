/**
 * Focus mode (X12): one key hides the side panels and chrome, leaving the photo and minimal navigation. Esc leaves it.
 * Pure, so the rules are tested without a browser. Nothing here is persisted: focus mode always starts off.
 */

export interface FocusKeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

/** What a key press does while focus mode is on: 'exit' for a plain Escape, otherwise null (left to the place). */
export function focusModeKey(on: boolean, event: FocusKeyLike): 'exit' | null {
  if (!on) return null;
  if (event.key !== 'Escape' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  return 'exit';
}

/** Whether focus mode shows: an open sheet or dialog (Settings, search, sign-in) always gets the full layout back. */
export function focusModeShown(on: boolean, sheetOpen: boolean): boolean {
  return on && !sheetOpen;
}
