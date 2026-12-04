/**
 * Detail at 100%: exact tiles from the full-size develop (pure; detailTile.test.ts).
 *
 * The first request develops the whole picture once and runs the slow, whole-picture part of the edit on it
 * (master16.ts `editStageRgb16`: lens, heal, own denoise; the 14–18 s per Z 8 frame). After that, each 512² tile is the
 * stage cut with a margin of context and finished alone (`finishStageRgb16` with the whole picture's long edge), which
 * is value for value the same crop of the whole render. A recipe whose finish depends on the whole frame (masks,
 * vignette, grain, dehaze, capture deconvolution: `finishTileSafe`) is finished once on the whole stage instead and cut.
 *
 * Only the staged picture is kept (one full-size picture at a time). When the stage itself changes (a noise slider),
 * the session says so and the engine develops again.
 */
import type { PhotoEdit } from '../../core/photoEdits';
import {
  editStageKey, editStageRgb16Threaded, finishStageRgb16, finishTileMargin, finishTileSafe, type DenoiseThreads, type Rgb16Image, type StagePlace,
} from '../../core/master16';
import { DEFAULT_FRAMING, lensCentre } from '../../core/photoFraming';
import type { V3PixelRect } from '../contract';

export const TILE_EDGE = 512;
/** Tiles kept (at most about 1.5 MB each at 16 bits): 48 is at most about 75 MB. */
export const KEEP_TILES = 48;

/** Part of a picture shrunk by `step` (each new pixel the mean of the step × step block it covers, clipped at the edges). */
export function shrinkRegion(image: Rgb16Image, rect: V3PixelRect, step: number): Rgb16Image {
  if (step <= 1) return cropRgb16(image, rect);
  const width = Math.ceil(rect.width / step), height = Math.ceil(rect.height / step);
  const data = new Uint16Array(width * height * 3);
  const right = Math.min(image.width, rect.x + rect.width), bottom = Math.min(image.height, rect.y + rect.height);
  for (let oy = 0; oy < height; oy += 1) {
    const y0 = rect.y + oy * step, y1 = Math.min(bottom, y0 + step);
    for (let ox = 0; ox < width; ox += 1) {
      const x0 = rect.x + ox * step, x1 = Math.min(right, x0 + step);
      let r = 0, g = 0, b = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let i = (y * image.width + x0) * 3, x = x0; x < x1; x += 1, i += 3) { r += image.data[i]; g += image.data[i + 1]; b += image.data[i + 2]; }
      }
      const n = Math.max(1, (y1 - y0) * (x1 - x0));
      const o = (oy * width + ox) * 3;
      data[o] = Math.round(r / n); data[o + 1] = Math.round(g / n); data[o + 2] = Math.round(b / n);
    }
  }
  return { width, height, data };
}

/** The grid tiles (TILE_EDGE squares, clipped at the picture's edges) that cover `view`. */
export function tilesFor(width: number, height: number, view: V3PixelRect, edge = TILE_EDGE): V3PixelRect[] {
  const x0 = Math.max(0, Math.floor(Math.max(0, view.x) / edge) * edge);
  const y0 = Math.max(0, Math.floor(Math.max(0, view.y) / edge) * edge);
  const x1 = Math.min(width, view.x + view.width), y1 = Math.min(height, view.y + view.height);
  const out: V3PixelRect[] = [];
  for (let y = y0; y < y1; y += edge) for (let x = x0; x < x1; x += edge) {
    out.push({ x, y, width: Math.min(edge, width - x), height: Math.min(edge, height - y) });
  }
  return out;
}

/** A rectangle clipped to the picture, whole pixels; null when nothing is left. */
export function clipRect(width: number, height: number, rect: V3PixelRect): V3PixelRect | null {
  const x = Math.max(0, Math.floor(rect.x)), y = Math.max(0, Math.floor(rect.y));
  const right = Math.min(width, Math.ceil(rect.x + rect.width)), bottom = Math.min(height, Math.ceil(rect.y + rect.height));
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

/** A copy of part of a picture. */
export function cropRgb16(image: Rgb16Image, rect: V3PixelRect): Rgb16Image {
  const data = new Uint16Array(rect.width * rect.height * 3);
  for (let row = 0; row < rect.height; row += 1) {
    const from = ((rect.y + row) * image.width + rect.x) * 3;
    data.set(image.data.subarray(from, from + rect.width * 3), row * rect.width * 3);
  }
  return { width: rect.width, height: rect.height, data };
}

/** One tile of a staged picture, finished alone with enough context to equal the whole render (finishTileSafe only). */
export function finishTile(stage: Rgb16Image, recipe: PhotoEdit, rect: V3PixelRect, imageEdge = Math.max(stage.width, stage.height)): Rgb16Image {
  const edge = imageEdge;
  const margin = finishTileMargin(recipe, edge);
  const outer = clipRect(stage.width, stage.height, { x: rect.x - margin, y: rect.y - margin, width: rect.width + 2 * margin, height: rect.height + 2 * margin })!;
  const piece = cropRgb16(stage, outer);
  finishStageRgb16(piece, recipe, edge);
  return cropRgb16(piece, { x: rect.x - outer.x, y: rect.y - outer.y, width: rect.width, height: rect.height });
}

/** The full-frame pixels a stepped tile reads, including finish context and the frame's sample-grid alignment. */
export function stepTileBox(width: number, height: number, recipe: PhotoEdit, asked: V3PixelRect, step: number): V3PixelRect | null {
  const rect = clipRect(width, height, asked);
  if (!rect) return null;
  const x = Math.floor(rect.x / step) * step, y = Math.floor(rect.y / step) * step;
  const edge = Math.max(Math.ceil(width / step), Math.ceil(height / step));
  const margin = finishTileMargin(recipe, edge) * step;
  const outer = clipRect(width, height, { x: x - margin, y: y - margin, width: rect.x + rect.width - x + 2 * margin, height: rect.y + rect.height - y + 2 * margin })!;
  const ox = Math.floor(outer.x / step) * step, oy = Math.floor(outer.y / step) * step;
  return { x: ox, y: oy, width: outer.x + outer.width - ox, height: outer.y + outer.height - oy };
}

/**
 * One tile at detail step (>1), shrunk and finished at its true size. Any viewport stage is placed in full-frame
 * coordinates so the origin, phase of the sample grid and the final partial image-edge block never change.
 */
export function finishTileAt(stage: Rgb16Image, recipe: PhotoEdit, rect: V3PixelRect, step: number, region?: DetailRegion): Rgb16Image {
  if (step <= 1) return finishTile(stage, recipe, rect);
  const width = region?.fullWidth ?? stage.width, height = region?.fullHeight ?? stage.height;
  const edge = Math.max(Math.ceil(width / step), Math.ceil(height / step));
  const box = stepTileBox(width, height, recipe, rect, step)!;
  const piece = shrinkRegion(stage, { ...box, x: box.x - (region?.x ?? 0), y: box.y - (region?.y ?? 0) }, step);
  finishStageRgb16(piece, recipe, edge);
  const inner = { x: (rect.x - box.x) / step, y: (rect.y - box.y) / step, width: Math.ceil(rect.width / step), height: Math.ceil(rect.height / step) };
  return cropRgb16(piece, { x: inner.x, y: inner.y, width: Math.min(inner.width, piece.width - inner.x), height: Math.min(inner.height, piece.height - inner.y) });
}

/** Stage a full-size picture in place for detail tiles, the own denoise on `threads` when there are any; returns its stage key. */
export async function stageFull(picture: Rgb16Image, recipe: PhotoEdit, threads: DenoiseThreads = async () => null, region?: DetailRegion): Promise<string> {
  const lens = region ? lensCentre(region.fullWidth, region.fullHeight, DEFAULT_FRAMING, 0) : lensCentre(picture.width, picture.height, DEFAULT_FRAMING, 0);
  await editStageRgb16Threaded(picture, recipe, lens, threads, region ? placeOf(region, picture) : undefined);
  return editStageKey(recipe);
}

/**
 * Where a detail session's picture sits when it is a region of the full-size develop (regionDetail.ts), not all of it:
 * its top-left on the full picture, and the full picture's size.
 */
export interface DetailRegion { x: number; y: number; fullWidth: number; fullHeight: number }

function placeOf(region: DetailRegion, picture: Rgb16Image): StagePlace {
  return {
    view: { x: region.x / region.fullWidth, y: region.y / region.fullHeight, w: picture.width / region.fullWidth, h: picture.height / region.fullHeight },
    aspect: region.fullHeight / region.fullWidth,
  };
}

const recipeKey = (recipe: PhotoEdit) => JSON.stringify(recipe);

/**
 * One photo's detail session: the staged full picture, the whole finish for a recipe that is not tile-safe (at most one),
 * and the last KEEP_TILES tiles. `tiles` returns null when the stage no longer matches (develop again).
 */
export class DetailSession {
  private readonly cache = new Map<string, Rgb16Image>();
  private whole: { key: string; picture: Rgb16Image } | null = null;
  /** Finishes run (tile or whole), for tests and the speed marks. */
  finishes = 0;

  /**
   * `region`: the stage is that region of the full-size develop (regionDetail.ts); tiles are asked for and returned in the
   * full picture's pixels, and only tile-safe recipes are finished. Only a native area staged from the full develop can serve step tiles.
   */
  constructor(readonly id: string, private readonly stage: Rgb16Image, readonly stageKey: string, readonly region: DetailRegion | null = null, private readonly nativeArea = false) {}

  get width(): number { return this.region?.fullWidth ?? this.stage.width; }
  get height(): number { return this.region?.fullHeight ?? this.stage.height; }

  /** The full picture's rectangle this session's stage holds. */
  get holds(): V3PixelRect { return { x: this.region?.x ?? 0, y: this.region?.y ?? 0, width: this.stage.width, height: this.stage.height }; }

  /**
   * Tiles for `rects` (original pixels), or null when the stage no longer matches the recipe (develop again), or 'outside'
   * when a region session doesn't hold one of them (develop the region around them, or the whole picture).
   * `step` > 1 (canvasView.ts detailStep) makes each at 1/step of the original's pixels per side, for a view between Fit
   * and 100%; 1 is full size. A browser region session only serves full-size tiles.
   */
  tiles(
    recipe: PhotoEdit, rects: readonly V3PixelRect[], step = 1, covers: (rects: readonly V3PixelRect[]) => boolean = () => true,
  ): { rect: V3PixelRect; picture: Rgb16Image }[] | null | 'outside' {
    const batch = this.iterateTiles(recipe, rects, step, covers);
    return !batch || batch === 'outside' ? batch : [...batch];
  }

  /** Validate the whole requested area before yielding any pixels; finish only as the caller consumes each tile. */
  iterateTiles(
    recipe: PhotoEdit, rects: readonly V3PixelRect[], step = 1, covers: (rects: readonly V3PixelRect[]) => boolean = () => true,
  ): IterableIterator<{ rect: V3PixelRect; picture: Rgb16Image }> | null | 'outside' {
    if (editStageKey(recipe) !== this.stageKey) return null;
    const at = Number.isInteger(step) && step > 1 ? step : 1;
    if (this.region && (!finishTileSafe(recipe) || !covers(rects) || (at > 1 && (!this.nativeArea || at > 4)))) return 'outside';
    if (this.region && at > 1) {
      const held = this.holds;
      if (rects.some((r) => {
        const box = stepTileBox(this.width, this.height, recipe, r, at);
        return box && (box.x < held.x || box.y < held.y || box.x + box.width > held.x + held.width
          || box.y + box.height > held.y + held.height);
      })) return 'outside';
    }
    return this.finishTiles(recipe, rects, at);
  }

  private *finishTiles(recipe: PhotoEdit, rects: readonly V3PixelRect[], at: number) {
    const key = recipeKey(recipe);
    const ox = this.region?.x ?? 0, oy = this.region?.y ?? 0;
    for (const asked of rects) {
      const clipped = clipRect(this.width, this.height, asked);
      if (!clipped) continue;
      // On the step's grid, so each tile pixel is one pixel of the picture shrunk by the step.
      const x = Math.floor(clipped.x / at) * at, y = Math.floor(clipped.y / at) * at;
      const rect = { x, y, width: clipped.x + clipped.width - x, height: clipped.y + clipped.height - y };
      const cacheKey = `${key}|${at}|${rect.x},${rect.y},${rect.width},${rect.height}`;
      let picture = this.cache.get(cacheKey);
      if (picture) {
        this.cache.delete(cacheKey);
      } else if (this.region) {
        picture = at > 1 ? finishTileAt(this.stage, recipe, rect, at, this.region)
          : finishTile(this.stage, recipe, { ...rect, x: rect.x - ox, y: rect.y - oy }, Math.max(this.width, this.height));
        this.finishes += 1;
      } else if (finishTileSafe(recipe)) {
        picture = finishTileAt(this.stage, recipe, rect, at);
        this.finishes += 1;
      } else if (at > 1) {
        // A recipe that needs the whole frame: finished once on the whole stage shrunk by the step, then cut.
        const wholeKey = `${key}|${at}`;
        if (!this.whole || this.whole.key !== wholeKey) {
          const small = shrinkRegion(this.stage, { x: 0, y: 0, width: this.stage.width, height: this.stage.height }, at);
          finishStageRgb16(small, recipe);
          this.whole = { key: wholeKey, picture: small };
          this.finishes += 1;
        }
        const inner = { x: rect.x / at, y: rect.y / at, width: Math.ceil(rect.width / at), height: Math.ceil(rect.height / at) };
        picture = cropRgb16(this.whole.picture, { ...inner, width: Math.min(inner.width, this.whole.picture.width - inner.x), height: Math.min(inner.height, this.whole.picture.height - inner.y) });
      } else {
        if (!this.whole || this.whole.key !== key) {
          const copy: Rgb16Image = { width: this.stage.width, height: this.stage.height, data: this.stage.data.slice() };
          finishStageRgb16(copy, recipe);
          this.whole = { key, picture: copy };
          this.finishes += 1;
        }
        picture = cropRgb16(this.whole.picture, rect);
      }
      this.cache.set(cacheKey, picture);
      while (this.cache.size > KEEP_TILES) this.cache.delete(this.cache.keys().next().value as string);
      yield { rect, picture };
    }
  }
}
