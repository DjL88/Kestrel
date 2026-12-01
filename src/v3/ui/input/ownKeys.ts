/**
 * Settings › Shortcuts: your own keys, as pure rules (unit-tested in ownKeys.test.ts). The commands live in commands.ts;
 * the chosen keys are saved with the other settings (settings.ts) and every key reader goes through `chordsFor`, so the
 * keyboard, the account menu's hints and the Shortcuts list all follow a change at once.
 *
 * - A key already doing something else is never taken silently: `keyConflicts` names who has it, and the Shortcuts tab
 *   asks before `assignKeys` swaps them (the other command gets this one's old key, or none).
 * - Some keys share by design, because only one place answers at a time: G is Go to Choose and, in Edit, the picks grid;
 *   E is Go to Edit and, in Edit, zoom to the eye; Mod+E is Go to Share and, on Share, save. Those never count as clashes.
 * - Keys a place reads for itself (Edit's C, M, H, F…, Choose's B, arrows, Enter, Space) and keys the browser or the
 *   system keep (Ctrl+W, Ctrl+C…) cannot be chosen, so a new key never breaks something that is not on the list.
 */
import { V3_COMMANDS, FOLLOWS_KEY, chordsFor, defaultChordsFor, type KeyOverrides, type V3Command, type V3CommandId } from './commands';

/** Commands that share a key on purpose (each pair is one place's own meaning and the shell's). */
const SHARE_BY_DESIGN: readonly (readonly [V3CommandId, V3CommandId])[] = [
  ['place.choose', 'view.picks'],
  ['place.edit', 'view.zoomEye'],
  ['place.share', 'share.save'],
];

function partners(a: V3CommandId, b: V3CommandId): boolean {
  return SHARE_BY_DESIGN.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

/** Keys a place reads itself (photoKeys.ts, Choose, Loupe, masks) or the browser keeps. */
export const RESERVED_CHORDS: ReadonlySet<string> = new Set([
  'Enter', 'Space', 'Tab', 'Shift+Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Delete', 'Backspace', 'ContextMenu',
  'Digit0', 'Digit1', 'Digit2', 'KeyB', 'KeyC', 'KeyD', 'KeyF', 'Shift+KeyF', 'KeyH', 'KeyM', 'KeyO', 'KeyR', 'F6', 'F10',
  'Alt+Digit1', 'Alt+Digit2', 'Alt+Digit3', 'Alt+Digit4', 'Alt+Digit5', 'Mod+Quote', 'Mod+Shift+KeyC', 'Mod+Shift+KeyV',
  'Mod+KeyA', 'Mod+KeyC', 'Mod+KeyV', 'Mod+KeyX', 'Mod+KeyW', 'Mod+KeyQ', 'Mod+KeyR', 'Mod+KeyT', 'Mod+KeyN', 'Mod+KeyP',
  'Mod+KeyF', 'Mod+Shift+KeyR', 'F5', 'F11', 'F12',
]);

/** The commands listed on the Shortcuts tab, in the order of the list: every command but those that follow another's key. */
export function editableCommands(): V3Command[] {
  return V3_COMMANDS.filter((command) => !FOLLOWS_KEY[command.id]);
}

/** The commands whose keys would clash if `id` took `chord`, in list order. A follower is reported as its leader. */
export function keyConflicts(own: KeyOverrides, id: V3CommandId, chord: string, isMac: boolean): V3CommandId[] {
  const found: V3CommandId[] = [];
  for (const command of V3_COMMANDS) {
    if (command.id === id || partners(command.id, id)) continue;
    if (!chordsFor(command.id, isMac, own).includes(chord)) continue;
    const shown = FOLLOWS_KEY[command.id] ?? command.id;
    if (shown === id || partners(shown, id) || found.includes(shown)) continue;
    found.push(shown);
  }
  return found;
}

/** True when the command's keys are not its usual ones. */
export function isChanged(own: KeyOverrides, id: V3CommandId, isMac: boolean): boolean {
  const mine = own[id];
  if (!mine) return false;
  const usual = defaultChordsFor(id, isMac);
  return mine.length !== usual.length || mine.some((chord, at) => chord !== usual[at]);
}

/** Keeps only real changes, so "Changed" and Reset all mean what they say. */
function tidy(own: KeyOverrides, isMac: boolean): KeyOverrides {
  const out: KeyOverrides = {};
  for (const [id, chords] of Object.entries(own) as [V3CommandId, readonly string[]][]) {
    if (chords && isChanged({ [id]: chords }, id, isMac)) out[id] = [...chords];
  }
  return out;
}

/**
 * `id` answers to `chords` from now on. Any other command that had one of those keys loses it and takes `id`'s old first
 * key in its place, when that key is free for it (a swap); otherwise it keeps its remaining keys, or none.
 */
export function assignKeys(own: KeyOverrides, id: V3CommandId, chords: readonly string[], isMac: boolean): KeyOverrides {
  const before = chordsFor(id, isMac, own);
  const next: Record<string, readonly string[]> = { ...own, [id]: [...chords] };
  const old = before.find((chord) => !chords.includes(chord)) ?? null;
  for (const chord of chords) {
    for (const other of keyConflicts(own, id, chord, isMac)) {
      const theirs = chordsFor(other, isMac, next as KeyOverrides).filter((one) => !chords.includes(one));
      next[other] = old && !RESERVED_CHORDS.has(old) && theirs.length === 0 ? [old] : theirs;
    }
  }
  return tidy(next as KeyOverrides, isMac);
}

/** Back to the usual keys for one command (asks the same way when that takes another's key). */
export function usualKeys(id: V3CommandId, isMac: boolean): string[] {
  return defaultChordsFor(id, isMac);
}

/** Saved overrides read back: only known commands, only short key names, at most three keys each. */
export function sanitiseKeyOverrides(raw: unknown): KeyOverrides {
  if (!raw || typeof raw !== 'object') return {};
  const known = new Set<string>(V3_COMMANDS.map((command) => command.id));
  const out: KeyOverrides = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!known.has(id) || !Array.isArray(value)) continue;
    const chords = value.filter((chord): chord is string => typeof chord === 'string' && chord.length > 0 && chord.length <= 40 && !RESERVED_CHORDS.has(chord));
    out[id as V3CommandId] = chords.slice(0, 3);
  }
  return out;
}

/** Whether a pressed key can be chosen: not a modifier alone, not one a place or the browser keeps. */
export function canChoose(chord: string | null): chord is string {
  return Boolean(chord) && !RESERVED_CHORDS.has(chord as string);
}
