/**
 * InFlight V3 "Places": borders in Share (owner decision, wireframe comments 30 Nov 2026).
 *
 * A border SHRINKS the photo to fit inside the shape; it never covers the photo. The shape keeps its size (a 1:1 post
 * stays 1:1), the border takes its own band round the edge, and the photo fills what is left, so the photo's own shape
 * becomes the inner area's shape (the Share wireframe: "Square 1:1 · white border, 5504×5504 · photo 5000×4800
 * inside"). The caller frames the photo at `photoAspect` (v3Framing.frameShape) and draws it into `photo`.
 *
 *  - Colours: none, warm white, black, or a colour from the photo (its average colour, softened).
 *  - Width: 0 to 15% of the shape's shorter side, the same on every side.
 *  - Deeper bottom: an optional deeper band at the bottom where the details (overlay rows) can sit instead of on the
 *    photo.
 *  - Never upsized: when the framed photo has fewer pixels than the inner area asks for, the whole output is made
 *    smaller in proportion, never enlarged; `scale` says by how much.
 *
 * The same plan is used for the preview and the export, so they match. Pure: no DOM. Unit-tested in borderLayout.test.ts.
 */

export type BorderKind = 'none' | 'warmWhite' | 'black' | 'fromPhoto' | 'custom';

export interface BorderSpec {
  kind: BorderKind;
  /** Width as % of the shape's shorter side, 0..15. */
  width: number;
  /** A deeper band at the bottom for details. */
  deeperBottom?: boolean;
  /** 'custom': any colour the person picked, #rrggbb. */
  colour?: string;
}

export interface PixelBox { x: number; y: number; width: number; height: number }

export interface BorderPlan {
  /** The file's size: the shape asked for, or smaller in proportion (never larger). */
  output: { width: number; height: number };
  /** Where the photo is drawn, whole pixels inside the output. */
  photo: PixelBox;
  /** The photo's shape (width over height) the caller must frame it at. */
  photoAspect: number;
  /** The border bands to fill (top, bottom, left, right), never overlapping the photo. */
  bands: PixelBox[];
  /** The deeper bottom band, where details can be written, or null. */
  detailsBand: PixelBox | null;
  /** Output size over the shape's asked size, at most 1. Below 1 means the photo had too few pixels to fill it. */
  scale: number;
}

export const MAX_BORDER_PERCENT = 15;
/** The deeper bottom: three times the side border, and at least this share of the shorter side. */
export const DEEP_BOTTOM_FACTOR = 3;
export const DEEP_BOTTOM_MIN = 0.06;

export const BORDER_COLOURS: Readonly<Record<Exclude<BorderKind, 'none' | 'fromPhoto' | 'custom'>, string>> = {
  warmWhite: '#f4efe8',
  black: '#000000',
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A spec read back safely. */
export function cleanBorder(value: Partial<BorderSpec> | null | undefined): BorderSpec {
  const colour = typeof value?.colour === 'string' && /^#[0-9a-f]{6}$/i.test(value.colour) ? value.colour.toLowerCase() : null;
  let kind: BorderKind = value && ['none', 'warmWhite', 'black', 'fromPhoto', 'custom'].includes(value.kind as string) ? (value.kind as BorderKind) : 'none';
  if (kind === 'custom' && !colour) kind = 'none';
  const width = value && finite(value.width) ? clamp(value.width, 0, MAX_BORDER_PERCENT) : 0;
  return { kind, width: kind === 'none' ? 0 : width, deeperBottom: kind !== 'none' && !!value?.deeperBottom, ...(kind === 'custom' && colour ? { colour } : {}) };
}

/** The border's pixel widths on a shape of this size: sides and top, and bottom. */
function pads(width: number, height: number, spec: BorderSpec) {
  const shorter = Math.min(width, height);
  const side = spec.kind === 'none' ? 0 : Math.round(shorter * spec.width / 100);
  const bottom = spec.kind === 'none' ? 0 : spec.deeperBottom ? Math.max(Math.round(side * DEEP_BOTTOM_FACTOR), Math.round(shorter * DEEP_BOTTOM_MIN)) : side;
  return { side, bottom };
}

/**
 * Plan the border for one shape. `source` is the size in pixels of the photo framed at the inner area's shape (what the
 * picture can give); without it, the shape's size is used as asked. Null when a size is unusable or the border would
 * leave no room for the photo.
 */
export function planBorder(input: { shapeWidth: number; shapeHeight: number; spec: BorderSpec; source?: { width: number; height: number } | null }): BorderPlan | null {
  const { shapeWidth: W, shapeHeight: H } = input;
  if (![W, H].every((v) => finite(v) && v >= 1 && v <= 40000)) return null;
  const spec = cleanBorder(input.spec);
  const asked = pads(Math.round(W), Math.round(H), spec);
  const innerW = Math.round(W) - 2 * asked.side, innerH = Math.round(H) - asked.side - asked.bottom;
  if (innerW < 1 || innerH < 1) return null;
  const photoAspect = innerW / innerH;

  // Never enlarged: the framed photo's pixels decide the most the inner area can be.
  let scale = 1;
  const src = input.source;
  if (src && finite(src.width) && finite(src.height) && src.width >= 1 && src.height >= 1) scale = Math.min(1, src.width / innerW, src.height / innerH);
  const outW = Math.max(1, Math.round(W * scale)), outH = Math.max(1, Math.round(H * scale));
  const { side, bottom } = scale === 1 ? asked : pads(outW, outH, spec);
  let photoW = outW - 2 * side, photoH = outH - side - bottom;
  if (photoW < 1 || photoH < 1) return null;
  // Rounding must not ask the photo for a pixel it does not have.
  if (src && finite(src.width) && finite(src.height)) { photoW = Math.min(photoW, Math.floor(src.width)); photoH = Math.min(photoH, Math.floor(src.height)); }
  const photo: PixelBox = { x: side, y: side, width: photoW, height: photoH };
  const bands: PixelBox[] = [];
  const add = (x: number, y: number, width: number, height: number) => { if (width > 0 && height > 0) bands.push({ x, y, width, height }); };
  add(0, 0, outW, photo.y);
  add(0, photo.y + photo.height, outW, outH - photo.y - photo.height);
  add(0, photo.y, photo.x, photo.height);
  add(photo.x + photo.width, photo.y, outW - photo.x - photo.width, photo.height);
  const detailsBand = spec.deeperBottom && bottom > side ? { x: 0, y: photo.y + photo.height, width: outW, height: outH - photo.y - photo.height } : null;
  return { output: { width: outW, height: outH }, photo, photoAspect, bands, detailsBand, scale: Math.min(1, outW / W) };
}

/**
 * "Colour from photo": the photo's average colour, softened (a third of the way to its own grey), as #rrggbb. Reads an
 * RGBA 8-bit picture (a proxy is plenty). Null when the picture cannot be read.
 */
export function colourFromPhoto(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): string | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || rgba.length !== width * height * 4) return null;
  let r = 0, g = 0, b = 0, n = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 65536)));
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const i = (y * width + x) * 4;
    if (rgba[i + 3] === 0) continue;
    r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2]; n += 1;
  }
  if (!n) return null;
  r /= n; g /= n; b /= n;
  const grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const soften = (c: number) => Math.round(clamp(c + (grey - c) / 3, 0, 255));
  return `#${[soften(r), soften(g), soften(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** The fill for a spec: a fixed colour, the photo's colour (given), or null for none. */
export function borderFill(spec: BorderSpec, photoColour: string | null): string | null {
  if (spec.kind === 'none' || spec.width <= 0) return null;
  if (spec.kind === 'fromPhoto') return photoColour && /^#[0-9a-f]{6}$/i.test(photoColour) ? photoColour.toLowerCase() : BORDER_COLOURS.warmWhite;
  if (spec.kind === 'custom') return spec.colour && /^#[0-9a-f]{6}$/i.test(spec.colour) ? spec.colour.toLowerCase() : BORDER_COLOURS.warmWhite;
  return BORDER_COLOURS[spec.kind];
}

/** British English drafts, for the integrator to add to src/i18n/areas/v3 (export.ts / Share). */
export const BORDER_WORDS_EN: Readonly<Record<string, string>> = {
  borderNone: 'None',
  borderWarmWhite: 'Warm white',
  borderBlack: 'Black',
  borderFromPhoto: 'Colour from photo',
  borderWidth: 'Width',
  borderDeeperBottom: 'Deeper bottom for details',
  borderShrinks: 'The border shrinks the photo to fit inside the shape; nothing is covered',
  borderSmaller: 'Made smaller to {width} × {height}: the photo has too few pixels to fill the shape, and it is never enlarged',
};
