/**
 * Share › Carousel › "Grid": one photo cut into rows × columns of touching tiles (a profile grid, such as 3 × 3), and
 * where a watermark drawn over a whole split picture falls in each piece (so a mark across a join stays seamless).
 *
 * - The grid is the largest frame of (columns × tile) by (rows × tile) inside the base frame, placed round the subject
 *   (or the middle), slid by the person's own offset along whichever direction has room.
 * - Every tile is the same whole number of pixels, side by side and row under row: no pixel lost or repeated, and
 *   never made larger than the photo gives.
 * - A profile grid shows the newest post first (top left), so tiles are posted bottom-right first. `postNumber` gives
 *   that order, and the saved files carry it, so the grid reads right on the profile.
 *
 * Pure: no DOM. Unit-tested in gridSplit.test.ts.
 */
import type { PixelRect } from './carouselSplit';
import type { FrameBox } from './v3Framing';

export const MIN_GRID = 1;
export const MAX_GRID = 4;
/** Grids people post most, offered first. */
export const COMMON_GRIDS: readonly { rows: number; cols: number }[] = [
  { rows: 1, cols: 3 }, { rows: 2, cols: 3 }, { rows: 3, cols: 3 },
];

export interface GridPlan {
  rows: number;
  cols: number;
  /** The whole grid, whole pixels of the base frame. */
  area: PixelRect;
  /** Each tile in reading order (left to right, top to bottom), whole pixels of the base frame. */
  tiles: PixelRect[];
  tileSize: { width: number; height: number };
  /** Which way the grid can slide in the base frame (none when it fills it). */
  free: 'x' | 'y' | 'none';
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const cleanGrid = (n: number) => clamp(Math.round(finite(n) ? n : 3), MIN_GRID, MAX_GRID);

/** At least two tiles: a 1 × 1 "grid" is just the photo. */
export function cleanRowsCols(rows: number, cols: number): { rows: number; cols: number } {
  const r = cleanGrid(rows), c = cleanGrid(cols);
  return r * c >= 2 ? { rows: r, cols: c } : { rows: r, cols: 2 };
}

/**
 * Plan a `rows` × `cols` grid of `tileAspect` tiles in a `width` × `height` base frame. `subject` is in fractions of
 * the base frame, or null. `offset` (−1..1) slides the grid along its free direction; null centres it on the subject.
 */
export function planGrid(input: {
  width: number; height: number; rows: number; cols: number; tileAspect: number; subject: FrameBox | null; offset?: number | null;
}): GridPlan | null {
  const W = Math.round(input.width), H = Math.round(input.height);
  if (!(W >= 1 && H >= 1) || !finite(input.tileAspect) || input.tileAspect <= 0) return null;
  const { rows, cols } = cleanRowsCols(input.rows, input.cols);
  const aspect = (cols * input.tileAspect) / rows;
  let areaW = W, areaH = W / aspect;
  if (areaH > H) { areaH = H; areaW = H * aspect; }
  // Whole-pixel tiles, all the same: the narrowest whole tile that fits decides.
  let tileW = Math.max(1, Math.floor(areaW / cols));
  // Rounding can leave a pixel spare: grow while a whole tile one pixel wider still fits both ways.
  while ((tileW + 1) * cols <= W && Math.round((tileW + 1) / input.tileAspect) * rows <= H) tileW += 1;
  let tileH = Math.max(1, Math.round(tileW / input.tileAspect));
  if (tileH * rows > H) { tileH = Math.max(1, Math.floor(H / rows)); tileW = Math.max(1, Math.min(Math.floor(W / cols), Math.round(tileH * input.tileAspect))); }
  const gw = tileW * cols, gh = tileH * rows;
  const freeX = W - gw, freeY = H - gh;
  const subject = input.subject && input.subject.w > 0 && input.subject.h > 0 ? input.subject : null;
  const cx = subject ? (subject.x + subject.w / 2) * W : W / 2;
  const cy = subject ? (subject.y + subject.h / 2) * H : H / 2;
  let x = Math.round(clamp(cx - gw / 2, 0, freeX));
  let y = Math.round(clamp(cy - gh / 2, 0, freeY));
  const free: GridPlan['free'] = freeX > 0 ? 'x' : freeY > 0 ? 'y' : 'none';
  if (finite(input.offset)) {
    const t = (clamp(input.offset, -1, 1) + 1) / 2;
    if (free === 'x') x = Math.round(t * freeX);
    if (free === 'y') y = Math.round(t * freeY);
  }
  const tiles: PixelRect[] = [];
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) tiles.push({ x: x + c * tileW, y: y + r * tileH, width: tileW, height: tileH });
  return { rows, cols, area: { x, y, width: gw, height: gh }, tiles, tileSize: { width: tileW, height: tileH }, free };
}

/** The grid's slide (−1..1) along its free direction, for the slider and the arrow keys. */
export function gridOffset(plan: GridPlan, width: number, height: number): number {
  const free = plan.free === 'x' ? Math.round(width) - plan.area.width : plan.free === 'y' ? Math.round(height) - plan.area.height : 0;
  if (free <= 0) return 0;
  const at = plan.free === 'x' ? plan.area.x : plan.area.y;
  return Math.round(((at / free) * 2 - 1) * 1000) / 1000;
}

/**
 * Posting number (1 = post first) of the tile at reading index `index` in a grid of `count` tiles. The profile shows
 * the newest post top left, so the last tile is posted first.
 */
export const postNumber = (index: number, count: number) => count - index;

/**
 * Where a whole split picture's box falls in one piece of it, at `scale` (piece pixels per base pixel): the watermark
 * is placed on the whole picture and each piece draws its own share of it, so a mark over a join meets exactly.
 */
export function pieceBox(whole: PixelRect, piece: PixelRect, scale = 1): PixelRect {
  return { x: (whole.x - piece.x) * scale, y: (whole.y - piece.y) * scale, width: whole.width * scale, height: whole.height * scale };
}

/** Whether a box (in the whole picture's pixels) touches a piece at all: a piece it misses draws nothing. */
export function touches(box: PixelRect, piece: PixelRect): boolean {
  return box.x < piece.x + piece.width && box.x + box.width > piece.x && box.y < piece.y + piece.height && box.y + box.height > piece.y;
}
