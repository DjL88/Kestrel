/**
 * When the editor's picture is shown larger than it was drawn (zoomed in), which part of the full-resolution photo to
 * draw again, at what scale, and where it lies over the picture. Pure, so it is unit tested; the drawing is in
 * src/components/useDetailRegion.ts.
 */
export interface Rect { left: number; top: number; width: number; height: number }

export interface DetailPlan {
  /** The part of the framed photo to draw, in its full-resolution pixels. */
  region: { x: number; y: number; width: number; height: number };
  /** Drawn at this share of full resolution (1 = the photo's own pixels). */
  scale: number;
  /** The same part as shares (0 to 1) of the framed photo, for masks and the lens centre. */
  view: { x: number; y: number; w: number; h: number };
  /** Where it lies over the picture's box, as percentages of the box. */
  place: { left: number; top: number; width: number; height: number };
}

/** Only worth drawing when the picture is shown at least this much larger than it was drawn. */
export const DETAIL_GAIN = 1.15;
/** The full-resolution picture is "more detail" only when it has at least this many times the drawn picture's edge (a
 * 2,560 px screen develop under a 2,200 px drawing is not). */
export const DETAIL_SOURCE_GAIN = 1.5;
/** Room round what is visible, so a small pan does not show the softer picture at once. */
const MARGIN = 0.1;
/** A detail drawing is at most this size, whatever the screen (memory and time stay bounded). */
export const DETAIL_MAX_PIXELS = 12_000_000;
export const DETAIL_MAX_EDGE = 4096;

/**
 * Whether the picture is shown larger than it was drawn (zoomed in past it): only then is a finer picture worth finding
 * for it. `picture` is any size with the picture's shape (its drawn size will do).
 */
export function shownEnlarged(input: {
  box: { width: number; height: number }; devicePixelRatio: number; renderedLongEdge: number;
  picture: { width: number; height: number }; fit?: 'cover' | 'contain';
}): boolean {
  const { box, picture } = input;
  const dpr = input.devicePixelRatio > 0 ? input.devicePixelRatio : 1;
  if (!(box.width > 0 && box.height > 0 && picture.width > 0 && picture.height > 0 && input.renderedLongEdge > 0)) return false;
  const fitScale = (input.fit ?? 'cover') === 'cover'
    ? Math.max(box.width / picture.width, box.height / picture.height) : Math.min(box.width / picture.width, box.height / picture.height);
  return Math.max(picture.width, picture.height) * fitScale * dpr > input.renderedLongEdge * DETAIL_GAIN;
}

/**
 * Whether another picture of the photo (the camera's full-size JPEG, the full-size develop) can give the zoomed-in part
 * more detail than the picture drawn: enough more pixels, and the same shape within 1%, so it lies exactly over it.
 */
export function finerDetailSource(candidate: { width: number; height: number }, drawn: { width: number; height: number }, renderedLongEdge: number): boolean {
  if (!(candidate.width > 0 && candidate.height > 0 && drawn.width > 0 && drawn.height > 0 && renderedLongEdge > 0)) return false;
  if (Math.abs((candidate.width / candidate.height) / (drawn.width / drawn.height) - 1) > 0.01) return false;
  return Math.max(candidate.width, candidate.height) >= renderedLongEdge * DETAIL_SOURCE_GAIN;
}

export function detailPlan(input: {
  box: Rect; visible: Rect; devicePixelRatio: number; renderedLongEdge: number;
  full: { width: number; height: number }; fit?: 'cover' | 'contain';
}): DetailPlan | null {
  const { box, visible, full } = input;
  const dpr = input.devicePixelRatio > 0 ? input.devicePixelRatio : 1;
  if (!(box.width > 0 && box.height > 0 && full.width > 0 && full.height > 0 && input.renderedLongEdge > 0)) return null;
  // The picture inside its box (object-fit), in screen pixels.
  const fitScale = (input.fit ?? 'cover') === 'cover'
    ? Math.max(box.width / full.width, box.height / full.height) : Math.min(box.width / full.width, box.height / full.height);
  const pictureW = full.width * fitScale, pictureH = full.height * fitScale;
  const pictureLeft = box.left + (box.width - pictureW) / 2, pictureTop = box.top + (box.height - pictureH) / 2;
  const shownLongEdge = Math.max(pictureW, pictureH) * dpr;
  const fullLongEdge = Math.max(full.width, full.height);
  if (shownLongEdge <= input.renderedLongEdge * DETAIL_GAIN || fullLongEdge < input.renderedLongEdge * DETAIL_SOURCE_GAIN) return null;

  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  let x0 = clamp((Math.max(visible.left, box.left) - pictureLeft) / pictureW);
  let y0 = clamp((Math.max(visible.top, box.top) - pictureTop) / pictureH);
  let x1 = clamp((Math.min(visible.left + visible.width, box.left + box.width) - pictureLeft) / pictureW);
  let y1 = clamp((Math.min(visible.top + visible.height, box.top + box.height) - pictureTop) / pictureH);
  if (!(x1 > x0 && y1 > y0)) return null;
  const mx = (x1 - x0) * MARGIN, my = (y1 - y0) * MARGIN;
  x0 = clamp(x0 - mx); y0 = clamp(y0 - my); x1 = clamp(x1 + mx); y1 = clamp(y1 + my);

  const rx = Math.floor(x0 * full.width), ry = Math.floor(y0 * full.height);
  const region = { x: rx, y: ry, width: Math.min(full.width, Math.ceil(x1 * full.width)) - rx, height: Math.min(full.height, Math.ceil(y1 * full.height)) - ry };
  if (region.width < 1 || region.height < 1) return null;
  // As many pixels as the screen shows there, never more than the photo has, and within the bounds above.
  let scale = Math.min(1, (pictureW * dpr) / full.width);
  const area = region.width * region.height * scale * scale;
  if (area > DETAIL_MAX_PIXELS) scale *= Math.sqrt(DETAIL_MAX_PIXELS / area);
  const edge = Math.max(region.width, region.height) * scale;
  if (edge > DETAIL_MAX_EDGE) scale *= DETAIL_MAX_EDGE / edge;
  // Not worth it when the bounds leave it no finer than the picture already shown.
  if (fullLongEdge * scale <= input.renderedLongEdge * DETAIL_GAIN) return null;

  const view = { x: region.x / full.width, y: region.y / full.height, w: region.width / full.width, h: region.height / full.height };
  const place = {
    left: ((pictureLeft - box.left + view.x * pictureW) / box.width) * 100,
    top: ((pictureTop - box.top + view.y * pictureH) / box.height) * 100,
    width: ((view.w * pictureW) / box.width) * 100,
    height: ((view.h * pictureH) / box.height) * 100,
  };
  return { region, scale, view, place };
}

/** Both pictures are compared at this long edge (drawn by the caller to exactly the same size). */
export const AGREEMENT_EDGE = 1024;
/** The detail may differ from the picture under it by at most this many 8-bit levels in any block's mean colour. */
export const AGREEMENT_TONE_LEVELS = 5;
/** And lie at most this many pixels off it (at AGREEMENT_EDGE; about 6 photo pixels on a 6,048 px frame). */
export const AGREEMENT_MAX_SHIFT = 1;
/** Each place is searched this far each way for the best match. */
const SEARCH = 4;
/** A place with less texture than this (luma standard deviation, 8-bit levels) cannot show where it lies, so it is skipped. */
const MIN_TEXTURE = 3;

export interface SmallPicture { width: number; height: number; rgba: ArrayLike<number> }

export interface Agreement {
  /** The largest difference in any block's mean red, green or blue, in 8-bit levels. */
  tone: number;
  /** The largest shift (pixels at the compared size, either way) at which a textured place matched best. */
  shift: number;
  /** Textured places compared for the shift (none: the shift is unknown and taken as 0). */
  places: number;
  agrees: boolean;
}

/**
 * Whether a picture drawn over another (the zoomed-in detail over the picture shown) is the same picture: its colour
 * and tone within AGREEMENT_TONE_LEVELS in every block of a 16-across grid, and lying within AGREEMENT_MAX_SHIFT pixels
 * at nine places from the centre to near the corners (where a different lens correction or crop shows most). Each place
 * is matched with its own mean taken away, so a tone difference does not move it. Both pictures must be the same size.
 * Otherwise the detail would change the picture as it appears, or misregister and show a seam as it is panned.
 */
export function pictureAgreement(base: SmallPicture, candidate: SmallPicture): Agreement {
  const { width, height } = base;
  if (!(width > 0 && height > 0) || candidate.width !== width || candidate.height !== height ||
      base.rgba.length < width * height * 4 || candidate.rgba.length < width * height * 4) {
    return { tone: Infinity, shift: Infinity, places: 0, agrees: false };
  }
  // Tone: block means on a grid 16 blocks across the long edge.
  const block = Math.max(1, Math.ceil(Math.max(width, height) / 16));
  let tone = 0;
  for (let by = 0; by < height; by += block) {
    for (let bx = 0; bx < width; bx += block) {
      const sums = [0, 0, 0, 0, 0, 0];
      let count = 0;
      for (let y = by; y < Math.min(height, by + block); y += 1) {
        for (let x = bx, i = (y * width + bx) * 4; x < Math.min(width, bx + block); x += 1, i += 4) {
          for (let c = 0; c < 3; c += 1) { sums[c] += base.rgba[i + c]; sums[c + 3] += candidate.rgba[i + c]; }
          count += 1;
        }
      }
      for (let c = 0; c < 3; c += 1) tone = Math.max(tone, Math.abs(sums[c] - sums[c + 3]) / count);
    }
  }
  // Geometry: luma at nine places, each searched SEARCH pixels each way.
  const luma = (rgba: ArrayLike<number>) => {
    const out = new Float32Array(width * height);
    for (let p = 0, i = 0; p < out.length; p += 1, i += 4) out[p] = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
    return out;
  };
  const a = luma(base.rgba), b = luma(candidate.rgba);
  const size = Math.max(8, Math.round(Math.min(width, height) / 8));
  let shift = 0, places = 0;
  for (const fy of [0.12, 0.5, 0.88]) {
    for (const fx of [0.1, 0.5, 0.9]) {
      const x0 = Math.round(fx * width - size / 2), y0 = Math.round(fy * height - size / 2);
      if (x0 - SEARCH < 0 || y0 - SEARCH < 0 || x0 + size + SEARCH > width || y0 + size + SEARCH > height) continue;
      let meanA = 0, sq = 0;
      for (let y = y0; y < y0 + size; y += 1) for (let x = x0; x < x0 + size; x += 1) { const v = a[y * width + x]; meanA += v; sq += v * v; }
      const n = size * size;
      meanA /= n;
      if (Math.sqrt(Math.max(0, sq / n - meanA * meanA)) < MIN_TEXTURE) continue;
      let best = Infinity, bestShift = 0;
      for (let dy = -SEARCH; dy <= SEARCH; dy += 1) {
        for (let dx = -SEARCH; dx <= SEARCH; dx += 1) {
          let meanB = 0;
          for (let y = y0; y < y0 + size; y += 1) for (let x = x0, j = (y + dy) * width + x0 + dx; x < x0 + size; x += 1, j += 1) meanB += b[j];
          meanB /= n;
          let error = 0;
          for (let y = y0; y < y0 + size; y += 1) {
            for (let x = x0, i = y * width + x0, j = (y + dy) * width + x0 + dx; x < x0 + size; x += 1, i += 1, j += 1) {
              error += Math.abs(a[i] - meanA - (b[j] - meanB));
            }
          }
          // Ties go to the smaller shift.
          const moved = Math.max(Math.abs(dx), Math.abs(dy));
          if (error < best - 1e-6 || (Math.abs(error - best) <= 1e-6 && moved < bestShift)) { best = error; bestShift = moved; }
        }
      }
      places += 1;
      shift = Math.max(shift, bestShift);
    }
  }
  return { tone, shift, places, agrees: tone <= AGREEMENT_TONE_LEVELS && shift <= AGREEMENT_MAX_SHIFT };
}
