/**
 * Docking panels for the V3 places, as pure rules so they are unit-tested without a browser.
 *
 * The behaviour is V2's DockPanel (src/v2/ui/shell/DockPanel.tsx) with V2's numbers (src/v2/ui/stub.ts setPanelDock):
 * a panel docks left or right, or floats; only a floating panel is dragged, by its header; its header never leaves the
 * window (12 px from the sides, 58 px from the top, 160 px of it kept in view); and each time it starts to float it is
 * placed 12 px in from the left of the work area and 88 px down. V3 adds only what the owner asked for (30 Nov):
 * "collapsed" (the photo gets the whole width; one button brings the panel back) and the choice remembered per screen
 * size, plus arrow keys on the grip so a floating panel can be moved without a mouse. Phones never float: the panel is
 * always the bottom sheet there.
 *
 * The shell layout lives here too, because docking keys on it:
 * - phone: narrower than 768 px;
 * - tablet: a touch screen 768 px or wider, the desktop layout with 48 px targets and the rail. Held upright (owner's
 *   tablet wireframe), Edit's panel is the bottom sheet under the photo (`usesSheet`); held sideways it docks;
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
  if (coarse) return 'tablet';
  return width >= WIDE_MIN_WIDTH ? 'wide' : 'desktop';
}

/**
 * Edit's panel is the bottom sheet on a phone, and on a tablet held upright up to 1,100 px wide (the photo keeps the
 * width; the rail stays at the side). A tablet held sideways docks the panel as a computer does.
 */
export function usesSheet(layout: ShellLayout, { width, height }: Pick<ViewportLike, 'width' | 'height'>): boolean {
  return layout === 'phone' || (layout === 'tablet' && height > width && width <= PORTRAIT_TABLET_MAX_WIDTH);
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

export function shownDock(state: DockState, layout: ShellLayout, sheet = layout === 'phone'): DockShown {
  return sheet ? 'sheet' : state.place;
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
  /** Where the work area starts (right of the rail), so a new floating panel never covers the places. */
  left?: number;
}

/** V2's numbers (DockPanel.tsx and stub.ts setPanelDock). */
export const V2_FLOAT = { margin: 12, top: 58, keepVisible: 160, startX: 12, startY: 88 } as const;

/** A floating panel always stays reachable: its header never leaves the window (V2's clamp, sized for V3). */
export function clampFloat(x: number, y: number, bounds: FloatBounds): { x: number; y: number } {
  const maxX = Math.max(bounds.margin, bounds.viewWidth - bounds.panelWidth - bounds.margin);
  const maxY = Math.max(bounds.top, bounds.viewHeight - bounds.keepVisible);
  return {
    x: Math.round(Math.min(maxX, Math.max(bounds.margin, x))),
    y: Math.round(Math.min(maxY, Math.max(bounds.top, y))),
  };
}

/** Where a panel is placed each time it starts to float (V2): 12 px into the work area, 88 px down, kept in the window. */
export function firstFloatPosition(bounds: FloatBounds): { x: number; y: number } {
  return clampFloat((bounds.left ?? 0) + V2_FLOAT.startX, V2_FLOAT.startY, bounds);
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
