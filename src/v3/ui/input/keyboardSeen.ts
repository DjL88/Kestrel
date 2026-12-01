/**
 * Whether this device has a real keyboard, for Settings › Shortcuts on a tablet or phone ("only with a keyboard", owner's
 * wireframe, 1 Dec). Browsers do not say so outright, so a key pressed outside a text field counts: an on-screen keyboard
 * only types into fields. Remembered on this device, so a tablet with a keyboard case keeps the tab after a reload.
 */
const KEY = 'inflight.v3.keyboardSeen';
let seen: boolean | null = null;
const listeners = new Set<() => void>();

function readSaved(): boolean {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1'; } catch { return false; }
}

export function keyboardSeen(): boolean {
  if (seen === null) seen = readSaved();
  return seen;
}

export function subscribeKeyboardSeen(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.closest !== 'function') return false;
  return Boolean(element.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

/** Starts listening; returns the stop. Stops by itself once a keyboard is seen. */
export function trackKeyboard(): () => void {
  if (typeof window === 'undefined' || keyboardSeen()) return () => undefined;
  const down = (event: KeyboardEvent) => {
    if (event.isComposing || isTyping(event.target) || !event.code) return;
    seen = true;
    try { localStorage.setItem(KEY, '1'); } catch { /* this window only */ }
    window.removeEventListener('keydown', down, true);
    for (const listener of listeners) listener();
  };
  window.addEventListener('keydown', down, true);
  return () => window.removeEventListener('keydown', down, true);
}
