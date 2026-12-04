/**
 * One list of everything a person can ask the V3 places to do, for the keyboard, the key sheet, the Undo and Redo
 * buttons, macro pads, dials, TourBox-type controllers and game controllers. A command is defined once here.
 *
 * Chords use V2's registry spelling and V2's own reader (`eventChord` in src/v2/ui/commands/keymap.ts): "KeyA",
 * "Mod+KeyZ" (Cmd on a Mac, Ctrl elsewhere), "?", "Equal", "F13". Space and Enter on a focused control are never taken
 * (V2's `keyAlreadyHandled`). Letter chords use the physical key (`event.code`), so they work on AZERTY as well.
 *
 * Two owners:
 * - shell: the shell runs it (places, Jobs, keys, Settings, Add photos, docking, the slider in use);
 * - place: the place on screen runs it, through `useRegisterCommands`. A place that has not registered a command keeps
 *   its own key handling; a pad or dial mapped to that command then sends the command's usual key (`fallback`), so
 *   devices work with every place from the start.
 */
import type { CommandId as V2CommandId } from '../../../v2/ui/commands/registry';
import type { TextKey } from '../text';

export type V3CommandId =
  | 'place.add' | 'place.choose' | 'place.edit' | 'place.share'
  | 'jobs.toggle' | 'help.keys' | 'view.focusMode' | 'app.search' | 'app.settings' | 'app.about' | 'file.open' | 'panel.dockCycle' | 'nav.back'
  | 'share.save'
  | 'edit.undo' | 'edit.redo'
  | 'photo.next' | 'photo.prev' | 'photo.keep' | 'photo.setAside' | 'photo.undecided'
  | 'photo.nextToReview' | 'photo.prevToReview'
  | 'view.before' | 'view.zoom' | 'view.zoomIn' | 'view.zoomOut' | 'view.zoomEye' | 'view.picks'
  | 'slider.up' | 'slider.down' | 'slider.upMore' | 'slider.downMore' | 'slider.reset'
  // The desktop menu bar's own items (src/providers/v3MenuBridge.ts): no key of their own, so typing never changes.
  | 'file.openFolder' | 'app.ownAi' | 'app.storage' | 'app.controls'
  | 'photo.rate0' | 'photo.rate1' | 'photo.rate2' | 'photo.rate3' | 'photo.rate4' | 'photo.rate5'
  | 'photos.selectAll' | 'photos.selectNone'
  | 'edit.copyEdit' | 'edit.pasteEdit' | 'edit.reset'
  | 'view.compare' | 'view.loupe' | 'view.filmstrip' | 'view.fullScreen';

export type CommandGroup = 'places' | 'photo' | 'panels';

/** A key the place already understands, sent when a device asks for a command the place has not registered. */
export interface FallbackKey { key: string; code: string; mod?: boolean; shift?: boolean }

export interface V3Command {
  id: V3CommandId;
  group: CommandGroup;
  label: TextKey;
  owner: 'shell' | 'place';
  /** Default chords, first is the one shown. Empty: no key by default (devices only). */
  chords: readonly string[];
  /** Still works while typing in a field (only Mod chords that fields do not use). */
  worksInFields: boolean;
  /** A held key repeats it. Decisions and place changes never repeat. */
  allowRepeat: boolean;
  /** Held down (before): the fallback key is held while the device button is. */
  hold?: boolean;
  fallback?: FallbackKey;
}

export const V3_COMMANDS: readonly V3Command[] = [
  { id: 'place.add', group: 'places', label: 'cmdPlaceAdd', owner: 'shell', chords: ['KeyA'], worksInFields: false, allowRepeat: false },
  // In Edit, G opens the picks grid when Edit registers `view.picks` (the same key means "the grid" in both places).
  { id: 'place.choose', group: 'places', label: 'cmdPlaceChoose', owner: 'shell', chords: ['KeyG'], worksInFields: false, allowRepeat: false },
  { id: 'place.edit', group: 'places', label: 'cmdPlaceEdit', owner: 'shell', chords: ['KeyE'], worksInFields: false, allowRepeat: false },
  { id: 'place.share', group: 'places', label: 'cmdPlaceShare', owner: 'shell', chords: ['KeyS', 'Mod+KeyE'], worksInFields: false, allowRepeat: false },
  { id: 'jobs.toggle', group: 'places', label: 'cmdJobsList', owner: 'shell', chords: ['KeyJ', 'KeyT'], worksInFields: false, allowRepeat: false },
  { id: 'help.keys', group: 'places', label: 'cmdKeys', owner: 'shell', chords: ['?'], worksInFields: false, allowRepeat: false },
  // Search every command by name or key (CommandSearch.tsx). Works from a text field too: no field uses Ctrl/Cmd+K.
  { id: 'app.search', group: 'places', label: 'cmdSearch', owner: 'shell', chords: ['Mod+KeyK'], worksInFields: true, allowRepeat: false },
  { id: 'app.settings', group: 'places', label: 'cmdSettings', owner: 'shell', chords: ['Mod+Comma'], worksInFields: true, allowRepeat: false },
  // No key: the desktop menu's Help › Build information… (src/providers/v3MenuBridge.ts) and a pad button can ask for it.
  { id: 'app.about', group: 'places', label: 'cmdAbout', owner: 'shell', chords: [], worksInFields: true, allowRepeat: false },
  { id: 'file.open', group: 'places', label: 'cmdOpen', owner: 'shell', chords: ['Mod+KeyO'], worksInFields: true, allowRepeat: false },
  { id: 'nav.back', group: 'places', label: 'cmdBack', owner: 'place', chords: ['Escape'], worksInFields: false, allowRepeat: false,
    fallback: { key: 'Escape', code: 'Escape' } },

  // On Share, Mod+E saves the files (Share registers it); elsewhere Mod+E goes to Share.
  { id: 'share.save', group: 'places', label: 'cmdShareSave', owner: 'place', chords: ['Mod+KeyE'], worksInFields: false, allowRepeat: false },

  { id: 'edit.undo', group: 'photo', label: 'cmdUndo', owner: 'place', chords: ['Mod+KeyZ'], worksInFields: false, allowRepeat: true,
    fallback: { key: 'z', code: 'KeyZ', mod: true } },
  { id: 'edit.redo', group: 'photo', label: 'cmdRedo', owner: 'place', chords: ['Mod+Shift+KeyZ'], worksInFields: false, allowRepeat: true,
    fallback: { key: 'Z', code: 'KeyZ', mod: true, shift: true } },
  { id: 'photo.next', group: 'photo', label: 'cmdNext', owner: 'place', chords: ['ArrowRight'], worksInFields: false, allowRepeat: true,
    fallback: { key: 'ArrowRight', code: 'ArrowRight' } },
  { id: 'photo.prev', group: 'photo', label: 'cmdPrev', owner: 'place', chords: ['ArrowLeft'], worksInFields: false, allowRepeat: true,
    fallback: { key: 'ArrowLeft', code: 'ArrowLeft' } },
  { id: 'photo.keep', group: 'photo', label: 'cmdKeep', owner: 'place', chords: ['KeyP'], worksInFields: false, allowRepeat: false,
    fallback: { key: 'p', code: 'KeyP' } },
  { id: 'photo.setAside', group: 'photo', label: 'cmdSetAside', owner: 'place', chords: ['KeyX'], worksInFields: false, allowRepeat: false,
    fallback: { key: 'x', code: 'KeyX' } },
  { id: 'photo.undecided', group: 'photo', label: 'cmdUndecided', owner: 'place', chords: ['KeyU'], worksInFields: false, allowRepeat: false,
    fallback: { key: 'u', code: 'KeyU' } },
  // Choose: the next (or previous) photo with no decision yet, as V2's N and Shift+N.
  { id: 'photo.nextToReview', group: 'photo', label: 'cmdNextToReview', owner: 'place', chords: ['KeyN'], worksInFields: false, allowRepeat: true },
  { id: 'photo.prevToReview', group: 'photo', label: 'cmdPrevToReview', owner: 'place', chords: ['Shift+KeyN'], worksInFields: false, allowRepeat: true },
  { id: 'view.before', group: 'photo', label: 'cmdBefore', owner: 'place', chords: ['Backslash'], worksInFields: false, allowRepeat: false, hold: true,
    fallback: { key: '\\', code: 'Backslash' } },
  { id: 'view.zoom', group: 'photo', label: 'cmdZoom', owner: 'place', chords: ['KeyZ'], worksInFields: false, allowRepeat: false,
    fallback: { key: '0', code: 'Digit0' } },
  { id: 'view.zoomIn', group: 'photo', label: 'cmdZoomIn', owner: 'place', chords: ['Equal'], worksInFields: false, allowRepeat: true,
    fallback: { key: '+', code: 'Equal' } },
  { id: 'view.zoomOut', group: 'photo', label: 'cmdZoomOut', owner: 'place', chords: ['Minus'], worksInFields: false, allowRepeat: true,
    fallback: { key: '-', code: 'Minus' } },
  // E is Go to Edit everywhere else; in Edit (which registers this) it zooms to a likely eye, as G opens the picks there.
  { id: 'view.zoomEye', group: 'photo', label: 'cmdZoomEye', owner: 'place', chords: ['KeyE'], worksInFields: false, allowRepeat: false },
  { id: 'view.picks', group: 'photo', label: 'cmdPlaceChoose', owner: 'place', chords: ['KeyG'], worksInFields: false, allowRepeat: false },

  { id: 'panel.dockCycle', group: 'panels', label: 'cmdDockCycle', owner: 'shell', chords: ['Mod+Shift+KeyD'], worksInFields: true, allowRepeat: false },
  // Focus mode (X12): hides the panels and chrome, leaving the photo. Esc or the key again shows them. ` is free everywhere.
  { id: 'view.focusMode', group: 'panels', label: 'cmdFocusMode', owner: 'shell', chords: ['Backquote'], worksInFields: false, allowRepeat: false },
  { id: 'slider.up', group: 'panels', label: 'cmdSliderUp', owner: 'shell', chords: [], worksInFields: true, allowRepeat: true },
  { id: 'slider.down', group: 'panels', label: 'cmdSliderDown', owner: 'shell', chords: [], worksInFields: true, allowRepeat: true },
  { id: 'slider.upMore', group: 'panels', label: 'cmdSliderUpMore', owner: 'shell', chords: [], worksInFields: true, allowRepeat: true },
  { id: 'slider.downMore', group: 'panels', label: 'cmdSliderDownMore', owner: 'shell', chords: [], worksInFields: true, allowRepeat: true },
  { id: 'slider.reset', group: 'panels', label: 'cmdSliderReset', owner: 'shell', chords: [], worksInFields: true, allowRepeat: false },

  // The desktop menu bar's items (src-tauri/src/app_menu.rs through src/providers/v3MenuBridge.ts). No chords: the menu
  // shows the standard ones itself (Ctrl/Cmd+A, Ctrl/Cmd+Shift+C …) and the places already answer those keys, so no
  // key changes meaning. The place on screen runs each one it can; the menu greys out the rest.
  { id: 'file.openFolder', group: 'places', label: 'addFolder', owner: 'shell', chords: [], worksInFields: true, allowRepeat: false },
  { id: 'app.ownAi', group: 'places', label: 'ownAiHeading', owner: 'shell', chords: [], worksInFields: true, allowRepeat: false },
  { id: 'app.storage', group: 'places', label: 'srcHeading', owner: 'shell', chords: [], worksInFields: true, allowRepeat: false },
  { id: 'app.controls', group: 'places', label: 'controlsHeading', owner: 'shell', chords: [], worksInFields: true, allowRepeat: false },
  { id: 'photo.rate0', group: 'photo', label: 'cmdRate0', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'photo.rate1', group: 'photo', label: 'cmdRate1', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'photo.rate2', group: 'photo', label: 'cmdRate2', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'photo.rate3', group: 'photo', label: 'cmdRate3', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'photo.rate4', group: 'photo', label: 'cmdRate4', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'photo.rate5', group: 'photo', label: 'cmdRate5', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'photos.selectAll', group: 'photo', label: 'cmdSelectAll', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'photos.selectNone', group: 'photo', label: 'selectNone', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'edit.copyEdit', group: 'photo', label: 'cmdCopyEdit', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'edit.pasteEdit', group: 'photo', label: 'cmdPasteEdit', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'edit.reset', group: 'photo', label: 'resetOriginal', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'view.compare', group: 'photo', label: 'compare', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'view.loupe', group: 'photo', label: 'cmLarge', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'view.filmstrip', group: 'photo', label: 'filmstrip', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
  { id: 'view.fullScreen', group: 'photo', label: 'fullScreen', owner: 'place', chords: [], worksInFields: false, allowRepeat: false },
];

/** The six Rate commands (no stars to five), for a place to register in one go: `rate(stars)` on each press. */
export const RATE_COMMANDS = ['photo.rate0', 'photo.rate1', 'photo.rate2', 'photo.rate3', 'photo.rate4', 'photo.rate5'] as const satisfies readonly V3CommandId[];
export function rateCommands(rate: (stars: number) => void): Partial<Record<V3CommandId, (phase: 'press' | 'release') => void>> {
  return Object.fromEntries(RATE_COMMANDS.map((id, stars) => [id, (phase: 'press' | 'release') => { if (phase === 'press') rate(stars); }]));
}

/** Each platform's own second key: Ctrl+Y redoes on Windows and Linux. */
const PLATFORM_ALTERNATES: readonly { id: V3CommandId; chord: string; mac: boolean }[] = [
  { id: 'edit.redo', chord: 'Mod+KeyY', mac: false },
];

export function commandById(id: V3CommandId): V3Command {
  const found = V3_COMMANDS.find((command) => command.id === id);
  if (!found) throw new Error(`Unknown V3 command ${id}`);
  return found;
}

/** A command's usual keys on this platform (the first is the one shown). */
export function defaultChordsFor(id: V3CommandId, isMac: boolean): string[] {
  const command = commandById(id);
  return [...command.chords, ...PLATFORM_ALTERNATES.filter((alt) => alt.id === id && alt.mac === isMac).map((alt) => alt.chord)];
}

/**
 * The person's own keys (Settings › Shortcuts, input/ownKeys.ts): a command listed here answers to these keys instead of
 * its usual ones. An empty list means no key. Kept with the other settings (settings.ts sets it as they load or change).
 */
export type KeyOverrides = Partial<Record<V3CommandId, readonly string[]>>;
let ownKeys: KeyOverrides = {};
export function setKeyOverrides(next: KeyOverrides): void { ownKeys = next; }

/** A command with no row of its own that keeps another's key: in Edit, the picks grid answers to Go to Choose's key. */
export const FOLLOWS_KEY: Partial<Record<V3CommandId, V3CommandId>> = { 'view.picks': 'place.choose' };

export function chordsFor(id: V3CommandId, isMac: boolean, own: KeyOverrides = ownKeys): string[] {
  const leader = FOLLOWS_KEY[id];
  const mine = own[id] ?? (leader ? own[leader] : undefined);
  return mine ? [...mine] : defaultChordsFor(id, isMac);
}

export interface ResolveInput {
  chord: string | null;
  isMac: boolean;
  /** Focus is in a text field, a select or a slider. */
  inField: boolean;
  repeat: boolean;
  /** Commands the place on screen has registered. */
  registered: ReadonlySet<V3CommandId>;
}

/**
 * The one command a key press means, or null.
 * - A place command runs only when the place registered it; otherwise the key is left to the place's own handler.
 * - When a key means both a place command the place registered and a shell command (G in Edit: picks grid, not
 *   Choose), the place wins.
 * - Commands that do not work in fields are ignored while typing; held keys repeat only repeatable commands.
 */
export function resolveV3Command({ chord, isMac, inField, repeat, registered }: ResolveInput): V3Command | null {
  if (!chord) return null;
  const matches = V3_COMMANDS.filter((command) => chordsFor(command.id, isMac).includes(chord));
  const place = matches.find((command) => command.owner === 'place' && registered.has(command.id));
  const shell = matches.find((command) => command.owner === 'shell');
  const command = place ?? shell ?? null;
  if (!command) return null;
  if (inField && !command.worksInFields) return null;
  if (repeat && !command.allowRepeat) return null;
  return command;
}

/** V2's commands that mean the same as a V3 one, so V2's game controller map drives V3 unchanged. */
export const FROM_V2: Partial<Record<V2CommandId, V3CommandId>> = {
  'help.toggle': 'help.keys',
  'photo.flag': 'photo.keep',
  'photo.reject': 'photo.setAside',
  'photo.unflag': 'photo.undecided',
  'photo.next': 'photo.next',
  'photo.prev': 'photo.prev',
  'photo.nextToReview': 'photo.nextToReview',
  'photo.prevToReview': 'photo.prevToReview',
  'view.grid': 'view.picks',
  'view.compare': 'view.before',
  'view.zoomIn': 'view.zoomIn',
  'view.zoomOut': 'view.zoomOut',
  'view.zoom100': 'view.zoom',
  'view.zoomFit': 'view.zoom',
  'adjust.sliderUp': 'slider.up',
  'adjust.sliderDown': 'slider.down',
  'adjust.sliderUpMore': 'slider.upMore',
  'adjust.sliderDownMore': 'slider.downMore',
  'edit.undo': 'edit.undo',
  'edit.redo': 'edit.redo',
  'file.export': 'place.share',
  'app.settings': 'app.settings',
};

/** Cmd is the main modifier on Apple devices, Ctrl elsewhere. */
export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent;
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** A synthetic key for a fallback, as KeyboardEvent options. Mod is Cmd on a Mac and Ctrl elsewhere. */
export function fallbackEventInit(fallback: FallbackKey, isMac: boolean): KeyboardEventInit {
  return {
    key: fallback.key, code: fallback.code, bubbles: true, cancelable: true,
    ctrlKey: Boolean(fallback.mod && !isMac), metaKey: Boolean(fallback.mod && isMac), shiftKey: Boolean(fallback.shift),
  };
}
