/**
 * V3 Settings, kept in this browser only (localStorage `inflight.v3.settings`). Reading fails soft: a private window or
 * blocked storage just means the defaults. Every place reads them through `useV3Settings` (gestures, overlay colour,
 * calm readouts); the shell applies the appearance ones to the root element.
 */
import { useSyncExternalStore } from 'react';
import { DEFAULT_CONTROLS, sanitiseControls, type ControlsProfile } from './input/controls';
import { setKeyOverrides, type KeyOverrides } from './input/commands';
import { sanitiseKeyOverrides } from './input/ownKeys';
import type { GraphicsChoice } from '../../providers/gpu/gpuFlag';

export type ThemeChoice = 'auto' | 'dark' | 'light';
/** The look (skin): only colour, type, shape, depth and motion change (skins.css); 'classic' is V3 as designed. */
export type LookChoice = 'classic' | 'clay' | 'tide' | 'graphite';
export const LOOKS: readonly LookChoice[] = ['classic', 'clay', 'tide', 'graphite'];
export type OverlayColour = 'copper' | 'blue' | 'yellow' | 'magenta' | 'white';
export type OverlayStyle = 'tint' | 'outline' | 'grey';

export const TEXT_SCALES = [1, 1.25, 1.5, 2] as const;
export type TextScale = (typeof TEXT_SCALES)[number];
export const OVERLAY_COLOURS: readonly OverlayColour[] = ['copper', 'blue', 'yellow', 'magenta', 'white'];
export const OVERLAY_STYLES: readonly OverlayStyle[] = ['tint', 'outline', 'grey'];

/** Overlay colours: each also differs in lightness, and the style (hatch, outline, grey) never relies on colour. */
export const OVERLAY_HEX: Record<OverlayColour, string> = {
  copper: '#e8743c', blue: '#4ea8de', yellow: '#f2d14b', magenta: '#d65db1', white: '#ffffff',
};

export interface GestureSwitches { swipe: boolean; pinch: boolean; doubleTap: boolean; hold: boolean; twoFingerTap: boolean }

export interface V3Settings {
  theme: ThemeChoice;
  look: LookChoice;
  textScale: TextScale;
  calmMotion: boolean;
  calmReadouts: boolean;
  mainColours: boolean;
  leftHanded: boolean;
  overlay: { colour: OverlayColour; style: OverlayStyle };
  gestures: GestureSwitches;
  controls: ControlsProfile;
  /** Edit my best: Auto edits every pick in the background (on), or edit by hand with Auto per photo (off). Remembered. */
  autoEditAll: boolean;
  /** Settings › Shortcuts: your own keys (input/ownKeys.ts); empty means the usual keys. */
  keys: KeyOverrides;
  /** Settings › Shortcuts: show each button's key beside its name ("Picks G"). Off by default, so buttons stay short. */
  keyHints: boolean;
  /** Settings › Graphics processor: Auto (the graphics processor may draw the edit picture once its self-test passes) or Off. */
  graphics: GraphicsChoice;
  /** Choose › Combine… (panorama and focus stack): a preview, off until the person turns it on in Settings. */
  combinePhotos: boolean;
}

export const DEFAULT_SETTINGS: V3Settings = {
  theme: 'auto',
  look: 'classic',
  textScale: 1,
  calmMotion: false,
  calmReadouts: false,
  mainColours: false,
  leftHanded: false,
  overlay: { colour: 'copper', style: 'tint' },
  gestures: { swipe: true, pinch: true, doubleTap: true, hold: true, twoFingerTap: true },
  controls: DEFAULT_CONTROLS,
  autoEditAll: true,
  keys: {},
  keyHints: false,
  graphics: 'auto',
  combinePhotos: false,
};

const bool = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
const oneOf = <T extends string | number>(list: readonly T[], value: unknown, fallback: T): T => (list.includes(value as T) ? (value as T) : fallback);

/** Saved settings read back; anything unknown is the default for that setting. */
export function sanitiseSettings(raw: unknown): V3Settings {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const overlay = (value.overlay && typeof value.overlay === 'object' ? value.overlay : {}) as Record<string, unknown>;
  const gestures = (value.gestures && typeof value.gestures === 'object' ? value.gestures : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  return {
    theme: oneOf<ThemeChoice>(['auto', 'dark', 'light'], value.theme, d.theme),
    look: oneOf<LookChoice>(LOOKS, value.look, d.look),
    textScale: oneOf<TextScale>(TEXT_SCALES, value.textScale, d.textScale),
    calmMotion: bool(value.calmMotion, d.calmMotion),
    calmReadouts: bool(value.calmReadouts, d.calmReadouts),
    mainColours: bool(value.mainColours, d.mainColours),
    leftHanded: bool(value.leftHanded, d.leftHanded),
    overlay: { colour: oneOf(OVERLAY_COLOURS, overlay.colour, d.overlay.colour), style: oneOf(OVERLAY_STYLES, overlay.style, d.overlay.style) },
    gestures: {
      swipe: bool(gestures.swipe, d.gestures.swipe), pinch: bool(gestures.pinch, d.gestures.pinch),
      doubleTap: bool(gestures.doubleTap, d.gestures.doubleTap), hold: bool(gestures.hold, d.gestures.hold),
      twoFingerTap: bool(gestures.twoFingerTap, d.gestures.twoFingerTap),
    },
    controls: value.controls === undefined ? d.controls : sanitiseControls(value.controls),
    autoEditAll: bool(value.autoEditAll, d.autoEditAll),
    keys: sanitiseKeyOverrides(value.keys),
    keyHints: bool(value.keyHints, d.keyHints),
    graphics: oneOf<GraphicsChoice>(['auto', 'off'], value.graphics, d.graphics),
    combinePhotos: bool(value.combinePhotos, d.combinePhotos),
  };
}

export const SETTINGS_KEY = 'inflight.v3.settings';
/** V2's display settings (src/providers/browserTheme.ts). Read once, only while V3 has none of its own. */
export const V2_DISPLAY_KEY = 'kestrel-display-v1';

/**
 * A V2 user's first V3 settings: the text size and calm display they chose in V2, where V3 has the same setting.
 * Everything else is V3's default. V2's colour theme is not carried: V2's Night is its default, so it says nothing
 * about a choice, and V3 follows the system unless asked. Never throws; unknown values are the default.
 */
export function settingsFromV2Display(raw: unknown): V3Settings {
  const v2 = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const textScale = v2.textSize === '125' ? 1.25 : v2.textSize === '150' ? 1.5 : DEFAULT_SETTINGS.textScale;
  const calm = v2.calm === true;
  return sanitiseSettings({ ...DEFAULT_SETTINGS, textScale, calmMotion: calm || DEFAULT_SETTINGS.calmMotion, calmReadouts: calm || DEFAULT_SETTINGS.calmReadouts });
}

function read(): V3Settings {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_SETTINGS;
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return sanitiseSettings(JSON.parse(raw));
    const v2 = localStorage.getItem(V2_DISPLAY_KEY);
    return v2 ? settingsFromV2Display(JSON.parse(v2)) : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

let current: V3Settings | null = null;
const listeners = new Set<() => void>();

export function getSettings(): V3Settings {
  if (!current) { current = read(); setKeyOverrides(current.keys); }
  return current;
}

/** Changes settings now (every place follows) and saves them when storage allows. */
export function updateSettings(change: (now: V3Settings) => V3Settings): void {
  current = sanitiseSettings(change(getSettings()));
  setKeyOverrides(current.keys);
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(current)); } catch { /* kept for this window only */ }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useV3Settings(): V3Settings {
  return useSyncExternalStore(subscribe, getSettings, getSettings);
}
