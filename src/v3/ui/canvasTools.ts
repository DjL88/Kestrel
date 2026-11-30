/**
 * Pure rules for the Edit canvas's V2 craft (owner, 30 Nov: "the outline was nice, the 3x3/4x4 cycle, the grid dots in
 * the background of the canvas, the iconography, seeing the image full screen"). Unit-tested in canvasTools.test.ts.
 */
import type { V3Photo } from '../contract';
import type { TextKey } from './text';

/** The grid over the photo, cycled by one button (and O): off → thirds → 3×3 → 4×4 → off. */
export type GridMode = 'off' | 'thirds' | '3x3' | '4x4';
export const GRID_MODES: readonly GridMode[] = ['off', 'thirds', '3x3', '4x4'];

export function nextGrid(mode: GridMode): GridMode {
  return GRID_MODES[(GRID_MODES.indexOf(mode) + 1) % GRID_MODES.length];
}

export const GRID_WORDS: Record<GridMode, TextKey> = { off: 'gridOff', thirds: 'gridThirds', '3x3': 'gridThree', '4x4': 'gridFour' };

/**
 * Where the grid's lines go, in % of the picture, and the points to mark. Thirds is the composition guide: its two
 * lines each way and the four points where they cross, ringed. 3×3 is the same cells as a plain alignment grid, with
 * each third split again by a fainter line (so straight edges can be lined up anywhere); 4×4 is quarters, as in V2.
 */
export function gridLines(mode: GridMode): { main: number[]; fine: number[]; points: { x: number; y: number }[] } {
  if (mode === 'thirds') {
    const at = [100 / 3, 200 / 3];
    return { main: at, fine: [], points: at.flatMap((x) => at.map((y) => ({ x, y }))) };
  }
  if (mode === '3x3') {
    return { main: [100 / 3, 200 / 3], fine: [1, 2, 4, 5, 7, 8].map((n) => (n * 100) / 9), points: [] };
  }
  if (mode === '4x4') return { main: [25, 50, 75], fine: [], points: [] };
  return { main: [], fine: [], points: [] };
}

/** A photo's name as shown: "puffin.cr3 · Copy 2" for a copy. */
export function photoTitle(photo: Pick<V3Photo, 'name' | 'copyOf' | 'copyNumber'>, copyWord: (n: number) => string): string {
  const n = copyNumberOf(photo);
  return n ? `${photo.name} · ${copyWord(n)}` : photo.name;
}

/** "Copy 2" for a copy, null for an original. */
export function copyNumberOf(photo: Pick<V3Photo, 'copyOf' | 'copyNumber'>): number | null {
  return photo.copyOf && typeof photo.copyNumber === 'number' && photo.copyNumber >= 2 ? photo.copyNumber : null;
}

/** The versions of a photo: its original first, then its copies in number order (the photo given may be either). */
export function versionsOf<P extends Pick<V3Photo, 'id' | 'copyOf' | 'copyNumber'>>(photos: readonly P[], id: string): P[] {
  const photo = photos.find((p) => p.id === id);
  if (!photo) return [];
  const root = photo.copyOf ?? photo.id;
  const original = photos.find((p) => p.id === root);
  const copies = photos.filter((p) => p.copyOf === root).sort((a, b) => (a.copyNumber ?? 0) - (b.copyNumber ?? 0));
  return original ? [original, ...copies] : copies;
}

/**
 * The photo a place opens on when you come back to it: the one you were on, while it is still one of the photos the
 * place shows; else the place's own first photo (null).
 */
export function keptPhoto(current: string | null, shown: readonly { id: string }[]): string | null {
  return current && shown.some((photo) => photo.id === current) ? current : null;
}

/** Where a keyboard tap point starts: the middle of the photo. */
export const TAP_POINT_START = { x: 0.5, y: 0.5 } as const;

/**
 * The keyboard tap point (Edit › Masks › Tap an area) after an arrow key: 2% of the photo a press, 10% with Shift,
 * kept inside the photo. Null for any other key (the key is then not the tap point's).
 */
export function moveTapPoint(point: { x: number; y: number }, key: string, shift: boolean): { x: number; y: number } | null {
  const step = shift ? 0.1 : 0.02;
  const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  const move = delta[key];
  if (!move) return null;
  const clamp = (v: number) => Math.round(Math.min(0.999, Math.max(0, v)) * 1000) / 1000;
  return { x: clamp(point.x + move[0]), y: clamp(point.y + move[1]) };
}
