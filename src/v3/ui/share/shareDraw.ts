/**
 * Share (P7): drawing one shape: the photo, its border, and on the "With overlay" version the overlay rows and the
 * watermark. The SAME function draws the preview on the canvas (scaled down) and the saved file (at full size), so the
 * preview is the export. Sizes of text and marks are shares of the output's shorter side, so they look the same at
 * every scale. Fonts are V2's bundled OFL fonts (overlayRows.ts OVERLAY_FONT_FACES), loaded before drawing (fontsReady).
 */
import { borderFill, colourFromPhoto } from '../../../core/borderLayout';
import { drawnRows, ninePointCentre, OVERLAY_FONT_FACES, rowLook, type NinePoint, type OverlayAlign, type OverlayFacts, type OverlayFontId, type OverlayRowsBlock } from '../../../core/overlayRows';
import type { ShareFinish, ShareWatermark } from '../../../core/shareDoc';
import { watermarkSpots } from '../../../core/watermark';
import type { FrameRect } from '../../../core/v3Framing';
import { pieceBox } from '../../../core/gridSplit';
import { sourceCut, type PhotoBase, type ShapeLayout } from '../sharePlan';
import { nameWordOptions } from '../../../v2/ui/utils/nameRules';

/** The InFlight kite (src/v3/ui/ShellIcons.tsx), 144 × 92 units. */
const KITE = 'M71.8,2.1 C75.8,2.1 79.6,4 82.1,7.2 C102.6,34.8 123.1,62.4 143.6,90 C121,76.2 91.5,62.5 71.8,52.6 C52.1,62.5 22.6,76.2 0,90 C20.5,62.4 41,34.8 61.5,7.2 C63.9,4 67.8,2.1 71.8,2.1Z';

export interface DrawSource {
  image: CanvasImageSource;
  width: number;
  height: number;
  /** The part of the upright picture this source shows (the whole picture for a preview, the base frame for a full-size cut). */
  rect: FrameRect;
}

export interface Box { x: number; y: number; width: number; height: number }

/** Where the text and the mark were drawn (output pixels at the drawing's scale), so the canvas can drag them. */
export interface DrawnParts { text: Box | null; mark: Box | null; photo: Box }

/** The edge margin of the nine points, as a share of the photo's shorter side (V2's default). */
const MARGIN = 0.04;

const fontCss = (id: OverlayFontId | undefined) => OVERLAY_FONT_FACES[id ?? 'inter']?.css ?? OVERLAY_FONT_FACES.inter.css;

/** Every bundled font a finish uses, loaded before drawing so the preview and the file use the real typeface. */
export async function fontsReady(finishes: readonly ShareFinish[]): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  const wanted = new Set<string>();
  for (const f of finishes) {
    if (f.overlay.on !== false) for (const row of f.overlay.rows) { const look = rowLook(row); wanted.add(`${look.weight} 20px ${fontCss(look.font)}`); }
    if (f.watermark.kind === 'signature') wanted.add(`italic 600 20px ${fontCss(f.watermark.font ?? 'playfair')}`);
    if (f.watermark.kind === 'signature' && f.watermark.text2) wanted.add(`500 20px ${fontCss(f.watermark.font ?? 'playfair')}`);
  }
  await Promise.all([...wanted].map((font) => document.fonts.load(font).catch(() => [])));
}

/** Relative lightness of #rrggbb, 0..1. */
function lightness(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Light ink on a dark ground and the other way round (never colour alone). */
function inkFor(ground: string | null): { ink: string; shadow: string | null } {
  if (!ground) return { ink: '#ffffff', shadow: 'rgba(0,0,0,0.55)' };
  return lightness(ground) > 0.55 ? { ink: '#1d1a17', shadow: null } : { ink: '#ffffff', shadow: null };
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Where a block of this size sits in `box`: its nine point, or where it was dragged (kept inside the photo). */
function placeBlock(box: Box, w: number, h: number, at: NinePoint, free: { x: number; y: number } | null | undefined, unit: number): { x: number; y: number } {
  const margin = (unit * MARGIN);
  let cx: number, cy: number;
  if (free) {
    cx = box.x + free.x * box.width; cy = box.y + free.y * box.height;
  } else {
    const c = ninePointCentre(at, { w: w / 2 / box.width, h: h / 2 / box.height }, 0);
    cx = box.x + c.x * box.width + (at.endsWith('left') || at === 'left' ? margin : at.endsWith('right') || at === 'right' ? -margin : 0);
    cy = box.y + c.y * box.height + (at.startsWith('top') ? margin : at.startsWith('bottom') ? -margin : 0);
  }
  const x = Math.min(box.x + box.width - w, Math.max(box.x, cx - w / 2));
  const y = Math.min(box.y + box.height - h, Math.max(box.y, cy - h / 2));
  return { x, y };
}

const sideOf = (at: NinePoint): OverlayAlign => (at.endsWith('left') || at === 'left' ? 'left' : at.endsWith('right') || at === 'right' ? 'right' : 'centre');

/**
 * The overlay rows: each in its own font, size, weight and colour, lined up left, centre or right, with an optional box
 * behind them, at a nine point or where the person dragged them. Returns where the block was drawn.
 */
export function drawRows(ctx: CanvasRenderingContext2D, block: OverlayRowsBlock, facts: OverlayFacts, box: Box, unit: number, ground: string | null): Box | null {
  const rows = drawnRows(block, facts, nameWordOptions());
  if (!rows.length) return null;
  const { ink, shadow } = inkFor(ground);
  const pad = block.box?.on ? Math.max(...rows.map((r) => rowLook(r.row).size)) * unit * block.box.padding : 0;
  const maxW = box.width - 2 * unit * MARGIN - 2 * pad;
  ctx.save();
  ctx.textBaseline = 'top';
  const lines = rows.map((r) => {
    const look = rowLook(r.row);
    const size = look.size * unit;
    const font = `${look.weight} ${size}px ${fontCss(look.font)}`;
    ctx.font = font;
    const text = look.upper ? r.text.toLocaleUpperCase() : r.text;
    return { text, size, font, colour: look.colour, width: Math.min(maxW, ctx.measureText(text).width) };
  });
  const textW = Math.max(...lines.map((l) => l.width));
  const textH = lines.reduce((sum, l) => sum + l.size * 1.25, 0) - (lines.length ? lines[lines.length - 1].size * 0.25 : 0);
  const w = textW + 2 * pad, h = textH + 2 * pad;
  const at = placeBlock(box, w, h, block.at, block.free, unit);
  const align = block.align ?? sideOf(block.at);
  if (block.box?.on) {
    ctx.globalAlpha = block.box.opacity;
    ctx.fillStyle = block.box.colour;
    roundRect(ctx, at.x, at.y, w, h, Math.max(...lines.map((l) => l.size)) * block.box.radius);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  // A shadow only helps bare text on a photo; a box or a border band is its own ground.
  if (shadow && !block.box?.on) { ctx.shadowColor = shadow; ctx.shadowBlur = unit * 0.008; ctx.shadowOffsetY = unit * 0.002; }
  ctx.textAlign = align === 'left' ? 'left' : align === 'right' ? 'right' : 'center';
  const x = align === 'left' ? at.x + pad : align === 'right' ? at.x + w - pad : at.x + w / 2;
  let y = at.y + pad;
  for (const line of lines) {
    ctx.font = line.font;
    ctx.fillStyle = line.colour ?? (block.box?.on ? (lightness(block.box.colour) > 0.55 ? '#1d1a17' : '#ffffff') : ink);
    ctx.fillText(line.text, x, y, maxW);
    y += line.size * 1.25;
  }
  ctx.restore();
  return { x: at.x, y: at.y, width: w, height: h };
}

/** Light or dark ink for a mark: as set, or by the photo's lightness behind it ('auto'). */
function markInk(ctx: CanvasRenderingContext2D, tone: ShareWatermark['tone'], area: Box): string {
  if (tone === 'light') return '#ffffff';
  if (tone === 'dark') return '#1d1a17';
  try {
    const x = Math.max(0, Math.floor(area.x)), y = Math.max(0, Math.floor(area.y));
    const w = Math.max(1, Math.min(Math.floor(area.width), ctx.canvas.width - x)), h = Math.max(1, Math.min(Math.floor(area.height), ctx.canvas.height - y));
    // Read a bounded sample: every pixel of a small area, a grid of a large one.
    const data = ctx.getImageData(x, y, w, h).data;
    const step = Math.max(1, Math.floor(data.length / 4 / 4096)) * 4;
    let sum = 0, n = 0;
    for (let i = 0; i < data.length; i += step) { sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]; n += 1; }
    return n && sum / n / 255 > 0.6 ? '#1d1a17' : '#ffffff';
  } catch {
    return '#ffffff';
  }
}

/** Where a mark goes on a picture's `box` (null: nothing to draw), without drawing it. */
export function markArea(mark: ShareWatermark, box: Box, unit: number, own: HTMLImageElement | null): Box | null {
  if (mark.kind === 'none') return null;
  const long = Math.max(box.width, box.height);
  const markWidth = long * mark.size;
  let markHeight: number;
  if (mark.kind === 'kite') markHeight = markWidth * (92 / 144);
  else if (mark.kind === 'image') { if (!own || !own.naturalWidth) return null; markHeight = markWidth * (own.naturalHeight / own.naturalWidth); }
  else { if (!mark.text.trim()) return null; markHeight = markWidth * (mark.text2?.trim() ? 0.46 : 0.3); }
  const { x, y } = placeBlock(box, markWidth, markHeight, mark.at, mark.free, unit * (0.035 / MARGIN));
  return { x, y, width: markWidth, height: markHeight };
}

/**
 * Light or dark ink for an 'auto' mark, read once from the picture behind the mark (`area` in the image's pixels), so
 * every piece of a split picture uses the same ink and a mark across a join meets exactly.
 */
export function inkUnder(image: CanvasImageSource, area: Box): string {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 32; canvas.height = 32;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx || !(area.width > 0 && area.height > 0)) return '#ffffff';
    ctx.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, 32, 32);
    const data = ctx.getImageData(0, 0, 32, 32).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    return sum / (data.length / 4) / 255 > 0.6 ? '#1d1a17' : '#ffffff';
  } catch {
    return '#ffffff';
  }
}

/** The ink a mark is drawn in when it is not 'auto' (null: read it from the picture). */
export const setInk = (mark: ShareWatermark): string | null => (mark.tone === 'dark' ? '#1d1a17' : mark.tone === 'auto' ? null : '#ffffff');

/**
 * The ink of a mark placed on a whole split picture (`whole`, base-frame pixels): as set, or read once from `image`
 * under the mark (`toImage` maps base-frame pixels to the image's), so every piece uses the same ink.
 */
export function splitInk(mark: ShareWatermark, own: HTMLImageElement | null, whole: Box, image: CanvasImageSource, toImage: (r: Box) => Box): string {
  const fixed = setInk(mark);
  if (fixed) return fixed;
  const area = markArea(mark, whole, Math.min(whole.width, whole.height), own);
  return area ? inkUnder(image, toImage(area)) : '#ffffff';
}

/**
 * Draw the share of a whole split picture's mark that falls on one piece of it. `whole` and `piece` are in base-frame
 * pixels; `scale` is the piece canvas's pixels per base-frame pixel. The canvas clips the rest, so pieces meet exactly.
 */
export function drawMarkOnPiece(ctx: CanvasRenderingContext2D, mark: ShareWatermark, own: HTMLImageElement | null, whole: Box, piece: Box, scale: number, ink: string) {
  const box = pieceBox(whole, piece, scale);
  drawMark(ctx, mark, box, Math.min(box.width, box.height), own, ink);
}

/**
 * A collage page's watermark: on the whole page, as the Formats shapes place it on a photo. The preview draws it on a
 * clear layer over the page, so 'auto' ink (read from the picture behind) is light ink in both the preview and the
 * file: what is shown is what is saved.
 */
export function drawCollageMark(ctx: CanvasRenderingContext2D, mark: { mark: ShareWatermark; own: HTMLImageElement | null }, width: number, height: number): Box | null {
  const fixed = mark.mark.tone === 'auto' ? { ...mark.mark, tone: 'light' as const } : mark.mark;
  return drawMark(ctx, fixed, { x: 0, y: 0, width, height }, Math.min(width, height), mark.own);
}

/** `ink`: the ink to use (a split picture reads it once for all its pieces); left out, it is read under the mark. */
export function drawMark(ctx: CanvasRenderingContext2D, mark: ShareWatermark, box: Box, unit: number, own: HTMLImageElement | null, ink?: string): Box | null {
  const area = markArea(mark, box, unit, own);
  if (!area) return null;
  const { x, y, width: markWidth, height: markHeight } = area;
  const paint = (x: number, y: number, ink: string) => {
    if (mark.kind === 'kite') {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(markWidth / 144, markHeight / 92);
      ctx.fillStyle = ink;
      ctx.fill(new Path2D(KITE));
      ctx.restore();
    } else if (mark.kind === 'image' && own) {
      ctx.drawImage(own, x, y, markWidth, markHeight);
    } else {
      // A signature, and its smaller second line (a website or a handle) under it.
      ctx.fillStyle = ink;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      const face = fontCss(mark.font ?? 'playfair');
      const second = mark.text2?.trim() ?? '';
      const firstH = second ? markHeight * (0.3 / 0.46) : markHeight;
      let size = firstH * 0.9;
      ctx.font = `italic 600 ${size}px ${face}`;
      const width = ctx.measureText(mark.text).width;
      if (width > markWidth) { size *= markWidth / width; ctx.font = `italic 600 ${size}px ${face}`; }
      ctx.fillText(mark.text, x, y + firstH / 2);
      if (second) {
        let small = (markHeight - firstH) * 0.85;
        ctx.font = `500 ${small}px ${face}`;
        const w2 = ctx.measureText(second).width;
        if (w2 > markWidth) { small *= markWidth / w2; ctx.font = `500 ${small}px ${face}`; }
        ctx.fillText(second, x, y + firstH + (markHeight - firstH) / 2);
      }
    }
  };
  if (mark.tile) {
    // Repeated across the photo in staggered rows (V2's tiled watermark, src/core/watermark.ts). Not draggable.
    const ink = mark.kind === 'image' ? '' : markInk(ctx, mark.tone ?? 'light', box);
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.width, box.height);
    ctx.clip();
    ctx.globalAlpha = mark.opacity;
    for (const spot of watermarkSpots(box.width, box.height, markWidth, markHeight, 'tiled')) paint(box.x + spot.x, box.y + spot.y, ink);
    ctx.restore();
    return null;
  }
  ink = mark.kind === 'image' ? '' : ink ?? markInk(ctx, mark.tone ?? 'light', area);
  ctx.save();
  ctx.globalAlpha = mark.opacity;
  paint(x, y, ink);
  ctx.restore();
  return area;
}

/**
 * Draw one shape at `scale` (1 = the file's own size) into a context the caller sized to the output × scale.
 * `photoColour` is the photo's own colour for a "From photo" border. Returns where the text and mark went.
 */
export function drawShape(ctx: CanvasRenderingContext2D, source: DrawSource, base: PhotoBase, layout: ShapeLayout, finish: ShareFinish, facts: OverlayFacts, overlay: boolean, photoColour: string | null, scale: number, own: HTMLImageElement | null): DrawnParts {
  const W = layout.output.width * scale, H = layout.output.height * scale;
  const fill = layout.border ? borderFill(finish.border, photoColour) : null;
  if (fill) { ctx.fillStyle = fill; ctx.fillRect(0, 0, W, H); }
  const cut = sourceCut(source.width, source.height, source.rect, base.rect, layout.photoFrac);
  const box = { x: layout.photoBox.x * scale, y: layout.photoBox.y * scale, width: layout.photoBox.width * scale, height: layout.photoBox.height * scale };
  ctx.save();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source.image, cut.x, cut.y, cut.width, cut.height, box.x, box.y, box.width, box.height);
  ctx.restore();
  if (!overlay) return { text: null, mark: null, photo: box };
  const unit = Math.min(W, H);
  const band = layout.border?.detailsBand;
  let text: Box | null;
  // With a deeper bottom, rows anchored at the bottom (not dragged) sit in the band, on the border's own colour.
  if (band && finish.overlay.at.startsWith('bottom') && !finish.overlay.free) {
    text = drawRows(ctx, { ...finish.overlay, at: finish.overlay.at === 'bottom-left' ? 'left' : finish.overlay.at === 'bottom-right' ? 'right' : 'centre' }, facts,
      { x: band.x * scale, y: band.y * scale, width: band.width * scale, height: band.height * scale }, unit, fill);
  } else {
    text = drawRows(ctx, finish.overlay, facts, box, unit, null);
  }
  const mark = drawMark(ctx, finish.watermark, box, unit, own);
  return { text, mark, photo: box };
}

/** The photo's own colour, softened, from a small copy of a picture. */
export function colourOf(image: CanvasImageSource, width: number, height: number): string | null {
  try {
    const scale = Math.min(1, 64 / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, w, h);
    return colourFromPhoto(ctx.getImageData(0, 0, w, h).data, w, h);
  } catch {
    return null;
  }
}

const images = new Map<string, Promise<HTMLImageElement>>();

/** An image from an object URL or data URL, loaded once. */
export function loadImage(url: string): Promise<HTMLImageElement> {
  let found = images.get(url);
  if (!found) {
    found = new Promise((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => { images.delete(url); reject(new Error('msgShareCouldNotDraw')); };
      image.src = url;
    });
    images.set(url, found);
    if (images.size > 200) images.delete(images.keys().next().value as string);
  }
  return found;
}
