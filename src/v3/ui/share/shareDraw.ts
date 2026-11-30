/**
 * Share (P7): drawing one shape: the photo, its border, and on the "With overlay" version the overlay rows and the
 * watermark. The SAME function draws the preview on the canvas (scaled down) and the saved file (at full size), so the
 * preview is the export. Sizes of text and marks are shares of the output's shorter side, so they look the same at
 * every scale. Fonts are V2's watermark fonts (src/core/watermark.ts).
 */
import { borderFill, colourFromPhoto } from '../../../core/borderLayout';
import { drawnRows, type NinePoint, type OverlayFacts, type OverlayRowsBlock } from '../../../core/overlayRows';
import type { ShareFinish, ShareWatermark } from '../../../core/shareDoc';
import { watermarkFont } from '../../../core/watermark';
import type { FrameRect } from '../../../core/v3Framing';
import { sourceCut, type PhotoBase, type ShapeLayout } from '../sharePlan';

/** The InFlight kite (src/v3/ui/ShellIcons.tsx), 144 × 92 units. */
const KITE = 'M71.8,2.1 C75.8,2.1 79.6,4 82.1,7.2 C102.6,34.8 123.1,62.4 143.6,90 C121,76.2 91.5,62.5 71.8,52.6 C52.1,62.5 22.6,76.2 0,90 C20.5,62.4 41,34.8 61.5,7.2 C63.9,4 67.8,2.1 71.8,2.1Z';

export interface DrawSource {
  image: CanvasImageSource;
  width: number;
  height: number;
  /** The part of the upright picture this source shows (the whole picture for a preview, the base frame for a full-size cut). */
  rect: FrameRect;
}

const ROW_SIZE = { title: 0.05, normal: 0.032, small: 0.026 } as const;

function anchor(at: NinePoint): { h: 'left' | 'centre' | 'right'; v: 'top' | 'middle' | 'bottom' } {
  const h = at.endsWith('left') || at === 'left' ? 'left' : at.endsWith('right') || at === 'right' ? 'right' : 'centre';
  const v = at.startsWith('top') ? 'top' : at.startsWith('bottom') ? 'bottom' : 'middle';
  return { h, v };
}

/** Light text on a dark ground and the other way round, by the ground's lightness (never colour alone). */
function inkFor(ground: string | null): { ink: string; shadow: string | null } {
  if (!ground) return { ink: '#ffffff', shadow: 'rgba(0,0,0,0.55)' };
  const hex = ground.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return light > 0.55 ? { ink: '#1d1a17', shadow: null } : { ink: '#ffffff', shadow: null };
}

export function drawRows(ctx: CanvasRenderingContext2D, block: OverlayRowsBlock, facts: OverlayFacts, box: { x: number; y: number; width: number; height: number }, unit: number, ground: string | null) {
  const rows = drawnRows(block, facts);
  if (!rows.length) return;
  const { h, v } = anchor(block.at);
  const pad = unit * 0.04;
  const { ink, shadow } = inkFor(ground);
  const heights = rows.map((row) => ROW_SIZE[row.style] * unit);
  const total = heights.reduce((sum, value) => sum + value * 1.25, 0);
  let y = v === 'top' ? box.y + pad : v === 'bottom' ? box.y + box.height - pad - total : box.y + (box.height - total) / 2;
  ctx.save();
  ctx.fillStyle = ink;
  ctx.textBaseline = 'top';
  ctx.textAlign = h === 'left' ? 'left' : h === 'right' ? 'right' : 'center';
  if (shadow) { ctx.shadowColor = shadow; ctx.shadowBlur = unit * 0.008; ctx.shadowOffsetY = unit * 0.002; }
  const x = h === 'left' ? box.x + pad : h === 'right' ? box.x + box.width - pad : box.x + box.width / 2;
  rows.forEach((row, i) => {
    const size = heights[i];
    ctx.font = `${row.style === 'title' ? 700 : 500} ${size}px ${watermarkFont('inter')}`;
    ctx.fillText(row.text, x, y, box.width - 2 * pad);
    y += size * 1.25;
  });
  ctx.restore();
}

export function drawMark(ctx: CanvasRenderingContext2D, mark: ShareWatermark, box: { x: number; y: number; width: number; height: number }, unit: number, own: HTMLImageElement | null) {
  if (mark.kind === 'none') return;
  const long = Math.max(box.width, box.height);
  const markWidth = long * mark.size;
  let markHeight: number;
  if (mark.kind === 'kite') markHeight = markWidth * (92 / 144);
  else if (mark.kind === 'image') { if (!own || !own.naturalWidth) return; markHeight = markWidth * (own.naturalHeight / own.naturalWidth); }
  else { if (!mark.text.trim()) return; markHeight = markWidth * 0.3; }
  const { h, v } = anchor(mark.at);
  const pad = unit * 0.035;
  const x = h === 'left' ? box.x + pad : h === 'right' ? box.x + box.width - pad - markWidth : box.x + (box.width - markWidth) / 2;
  const y = v === 'top' ? box.y + pad : v === 'bottom' ? box.y + box.height - pad - markHeight : box.y + (box.height - markHeight) / 2;
  ctx.save();
  ctx.globalAlpha = mark.opacity;
  if (mark.kind === 'kite') {
    ctx.translate(x, y);
    ctx.scale(markWidth / 144, markHeight / 92);
    ctx.fillStyle = '#ffffff';
    ctx.fill(new Path2D(KITE));
  } else if (mark.kind === 'image' && own) {
    ctx.drawImage(own, x, y, markWidth, markHeight);
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let size = markHeight * 0.9;
    ctx.font = `italic 600 ${size}px ${watermarkFont('serif')}`;
    const width = ctx.measureText(mark.text).width;
    if (width > markWidth) { size *= markWidth / width; ctx.font = `italic 600 ${size}px ${watermarkFont('serif')}`; }
    ctx.fillText(mark.text, x, y + markHeight / 2);
  }
  ctx.restore();
}

/**
 * Draw one shape at `scale` (1 = the file's own size) into a context the caller sized to the output × scale.
 * `photoColour` is the photo's own colour for a "From photo" border.
 */
export function drawShape(ctx: CanvasRenderingContext2D, source: DrawSource, base: PhotoBase, layout: ShapeLayout, finish: ShareFinish, facts: OverlayFacts, overlay: boolean, photoColour: string | null, scale: number, own: HTMLImageElement | null) {
  const W = layout.output.width * scale, H = layout.output.height * scale;
  const fill = layout.border ? borderFill(finish.border, photoColour) : null;
  if (fill) { ctx.fillStyle = fill; ctx.fillRect(0, 0, W, H); }
  const cut = sourceCut(source.width, source.height, source.rect, base.rect, layout.photoFrac);
  const box = { x: layout.photoBox.x * scale, y: layout.photoBox.y * scale, width: layout.photoBox.width * scale, height: layout.photoBox.height * scale };
  ctx.save();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source.image, cut.x, cut.y, cut.width, cut.height, box.x, box.y, box.width, box.height);
  ctx.restore();
  if (!overlay) return;
  const unit = Math.min(W, H);
  const band = layout.border?.detailsBand;
  // With a deeper bottom, rows anchored at the bottom sit in the band, on the border's own colour.
  if (band && finish.overlay.at.startsWith('bottom')) {
    drawRows(ctx, { ...finish.overlay, at: finish.overlay.at === 'bottom-left' ? 'left' : finish.overlay.at === 'bottom-right' ? 'right' : 'centre' } as OverlayRowsBlock, facts,
      { x: band.x * scale, y: band.y * scale, width: band.width * scale, height: band.height * scale }, unit, fill);
  } else {
    drawRows(ctx, finish.overlay, facts, box, unit, null);
  }
  drawMark(ctx, finish.watermark, box, unit, own);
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
