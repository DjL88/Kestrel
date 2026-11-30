/**
 * Docking panels for the V3 places, as pure rules so they are unit-tested without a browser.
 *
 * The behaviour is V2's DockPanel (src/v2/ui/shell/DockPanel.tsx): a panel docks left or right, or floats and is dragged
 * by its header, kept inside the window. V3 adds "collapsed" (the photo gets the whole width; one button brings the
 * panel back) and remembers the choice per screen size, so a laptop and a wide monitor each keep their own layout.
 * Phones never float: the panel is always the bottom sheet there.
 *
 * The shell layout lives here too, because docking keys on it:
 * - phone: narrower than 768 px, or a touch tablet held upright (portrait tablets use the phone layout);
 * - tablet: a touch screen held sideways, the desktop layout with 48 px targets;
 * - desktop and wide (1680 px and more): mouse or trackpad.
 */
import type { DockPosition } from '../../../v2/ui/contract';

export type ShellLayout = 'phone' | 'tablet' | 'desktop' | 'wide';

export interface ViewportLike { width: number; height: number; coarse: boolean }

export const PHONE_MAX_WIDTH = 767;
export const PORTRAIT_TABLET_MAX_WIDTH = 1100;
export const WIDE_MIN_WIDTH = 1680;

export function shellLayoutFor({ width, height, coarse }: ViewportLike): ShellLayout {
  if (!(width > 0)) return 'desktop';
  if (width <= PHONE_MAX_WIDTH) return 'phone';
  if (coarse && height > width && width <= PORTRAIT_TABLET_MAX_WIDTH) return 'phone';
  if (coarse) return 'tablet';
  return width >= WIDE_MIN_WIDTH ? 'wide' : 'desktop';
}

/** Where a panel sits: V2's three places plus collapsed. */
export type DockPlace = DockPosition | 'collapsed';
/** What is shown: on a phone always the sheet. */
export type DockShown = DockPlace | 'sheet';

/** Ctrl/Cmd+Shift+D walks this order. */
export const DOCK_CYCLE: readonly DockPlace[] = ['right', 'left', 'float', 'collapsed'];

export function nextDockPlace(place: DockPlace): DockPlace {
  const at = DOCK_CYCLE.indexOf(place);
  return DOCK_CYCLE[(at + 1) % DOCK_CYCLE.length] ?? 'right';
}

export interface DockState {
  place: DockPlace;
  /** Top-left of a floating panel in CSS pixels; null until it has floated once (then it starts at the right). */
  x: number | null;
  y: number | null;
}

export const DEFAULT_DOCK: DockState = { place: 'right', x: null, y: null };

export function shownDock(state: DockState, layout: ShellLayout): DockShown {
  return layout === 'phone' ? 'sheet' : state.place;
}

/** One saved layout per panel and per screen size. */
export function dockStorageKey(panelId: string, layout: ShellLayout): string {
  return `inflight.v3.dock.${panelId}.${layout}`;
}

const isPlace = (value: unknown): value is DockPlace => typeof value === 'string' && (DOCK_CYCLE as readonly string[]).includes(value);
const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null);

/** A saved layout read back; anything unreadable is the default, never an error. */
export function parseDockState(raw: string | null | undefined): DockState {
  if (!raw) return DEFAULT_DOCK;
  try {
    const value = JSON.parse(raw) as Partial<Record<keyof DockState, unknown>>;
    return { place: isPlace(value.place) ? value.place : 'right', x: finite(value.x), y: finite(value.y) };
  } catch {
    return DEFAULT_DOCK;
  }
}

export interface FloatBounds {
  viewWidth: number;
  viewHeight: number;
  panelWidth: number;
  /** How much of the panel must stay on screen vertically (its header and some content). */
  keepVisible: number;
  /** Space kept clear at the top (the top bar) and at the edges. */
  top: number;
  margin: number;
}

/** A floating panel always stays reachable: its header never leaves the window (V2's clamp, sized for V3). */
export function clampFloat(x: number, y: number, bounds: FloatBounds): { x: number; y: number } {
  const maxX = Math.max(bounds.margin, bounds.viewWidth - bounds.panelWidth - bounds.margin);
  const maxY = Math.max(bounds.top, bounds.viewHeight - bounds.keepVisible);
  return {
    x: Math.round(Math.min(maxX, Math.max(bounds.margin, x))),
    y: Math.round(Math.min(maxY, Math.max(bounds.top, y))),
  };
}

/** Where a panel floats the first time: near the right edge, under the top bar. */
export function firstFloatPosition(bounds: FloatBounds): { x: number; y: number } {
  return clampFloat(bounds.viewWidth - bounds.panelWidth - 24, bounds.top + 16, bounds);
}

export const NUDGE = 16;
export const NUDGE_FAR = 64;

/** Arrow keys on a floating panel's grip move it; Shift moves it further. Null for any other key. */
export function nudgeFloat(position: { x: number; y: number }, key: string, shift: boolean, bounds: FloatBounds): { x: number; y: number } | null {
  const step = shift ? NUDGE_FAR : NUDGE;
  const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  const move = delta[key];
  if (!move) return null;
  return clampFloat(position.x + move[0], position.y + move[1], bounds);
}
