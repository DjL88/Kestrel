/**
 * Details on the picture: a title the person types, the camera settings read live from each file, and their name or
 * mark. Camera and lens names are tidied with the same rules as V2 ("NIKON CORPORATION NIKON Z 8" → "Nikon Z8").
 * A value the file does not have is left out, never guessed. Pure: the worker draws what this lays out.
 */
import { friendlyCamera, friendlyLens } from '../../core/autoCorrectNames';
import { shutterText } from './details';
import type { Exif } from '../engine/types';

export type TokenId = 'camera' | 'lens' | 'focal' | 'aperture' | 'shutter' | 'iso' | 'date';
export const TOKENS: readonly { id: TokenId; label: string }[] = [
  { id: 'camera', label: 'Camera' }, { id: 'lens', label: 'Lens' }, { id: 'focal', label: 'mm' }, { id: 'aperture', label: 'f/' },
  { id: 'shutter', label: 'Shutter' }, { id: 'iso', label: 'ISO' }, { id: 'date', label: 'Date' },
];

export interface DetailsStyle {
  on: boolean;
  /** Frame: the photo sits in a border with the words below, at the same output size. Corner: words on the photo. */
  place: 'frame' | 'corner';
  frame: 'white' | 'black';
  tokens: TokenId[];
  /** Your name or mark, bottom right ("© Dave Leitch"). Empty for none. */
  mark: string;
}
export const DEFAULT_STYLE: DetailsStyle = { on: false, place: 'frame', frame: 'white', tokens: ['camera', 'lens', 'focal', 'aperture', 'shutter', 'iso'], mark: '' };

const ok = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Each token's text for one photo, or null when the file does not say. */
export function tokenValues(exif: Exif): Record<TokenId, string | null> {
  const raw = [exif.make, exif.model].filter(Boolean).join(' ');
  const camera = raw ? friendlyCamera(raw) : '';
  return {
    camera: camera || null,
    lens: exif.lens ? friendlyLens(exif.lens) || null : null,
    focal: ok(exif.focalLength) ? `${Math.round(exif.focalLength)} mm` : null,
    aperture: ok(exif.fNumber) ? `f/${Math.round(exif.fNumber * 10) / 10}` : null,
    shutter: ok(exif.exposureTime) ? shutterText(exif.exposureTime) : null,
    iso: ok(exif.iso) ? `ISO ${Math.round(exif.iso).toLocaleString('en-GB')}` : null,
    date: ok(exif.takenAt) ? new Date(exif.takenAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null,
  };
}

/** The details line for one photo: the chosen tokens in their usual order, missing ones left out. */
export function detailsText(exif: Exif, tokens: readonly TokenId[]): string {
  const values = tokenValues(exif);
  return TOKENS.filter((t) => tokens.includes(t.id)).map((t) => values[t.id]).filter(Boolean).join(' · ');
}

export interface OverlayText { text: string; x: number; y: number; size: number; weight: 400 | 700; align: 'left' | 'right' | 'center'; colour: string; maxWidth: number }
export interface OverlayPlan {
  width: number; height: number;
  /** Where the photo is drawn (scaled to fit inside the frame, never stretched). */
  image: { x: number; y: number; w: number; h: number };
  background: string | null;
  /** A soft dark band behind words drawn on the photo, so they read on any picture. */
  shade: { y: number; h: number } | null;
  texts: OverlayText[];
}

/** Lays out one output of size w × h. Words: title (bold), details line, mark. Empty words are left out. */
export function overlayPlan(w: number, h: number, style: DetailsStyle, words: { title: string; line: string }): OverlayPlan {
  const title = words.title.trim(), line = words.line.trim(), mark = style.mark.trim();
  const long = Math.max(w, h);
  if (style.place === 'corner') {
    const pad = Math.round(long * 0.025), size = Math.max(12, Math.round(long * 0.02));
    const texts: OverlayText[] = [];
    const left: { text: string; weight: 400 | 700; size: number }[] = [];
    if (title) left.push({ text: title, weight: 700, size: Math.round(size * 1.3) });
    if (line) left.push({ text: line, weight: 400, size });
    let y = h - pad;
    for (const t of [...left].reverse()) { texts.push({ ...t, x: pad, y, align: 'left', colour: '#ffffff', maxWidth: (mark ? 0.62 : 0.94) * w }); y -= t.size * 1.35; }
    if (mark) texts.push({ text: mark, x: w - pad, y: h - pad, size, weight: 700, align: 'right', colour: '#ffffff', maxWidth: 0.32 * w });
    const top = Math.min(h - pad - size, y);
    return { width: w, height: h, image: { x: 0, y: 0, w, h }, background: null, shade: texts.length ? { y: Math.max(0, top - pad), h: h - Math.max(0, top - pad) } : null, texts };
  }
  const border = Math.round(long * 0.03);
  const size = Math.max(12, Math.round(long * 0.018));
  const rows = (title ? 1.4 : 0) + (line ? 1 : 0) + (mark && !title && !line ? 1 : 0);
  const band = rows > 0 ? Math.round(size * (rows * 1.5 + 1.2)) : 0;
  const boxW = w - border * 2, boxH = h - border * 2 - band;
  // The photo's own shape is kept: it fits the space above the words, centred.
  const ink = style.frame === 'white' ? '#1d1c1a' : '#f1ede6', soft = style.frame === 'white' ? '#5d5a53' : '#b9b3a8';
  // The output keeps its own shape, so the photo is that shape too; words line up with its edges.
  const placed = fitInside(w, h, { x: border, y: border, w: boxW, h: boxH });
  const texts: OverlayText[] = [];
  let y = h - border - band + size * 1.1;
  const centre = !mark;
  const x = centre ? w / 2 : placed.x;
  const align = centre ? 'center' : 'left';
  const maxWidth = centre ? boxW : placed.w * 0.66;
  if (title) { y += size * 1.4 * 0.5; texts.push({ text: title, x, y, size: Math.round(size * 1.4), weight: 700, align, colour: ink, maxWidth }); y += size * 1.4; }
  if (line) { y += size * 0.5; texts.push({ text: line, x, y, size, weight: 400, align, colour: soft, maxWidth }); }
  if (mark) texts.push({ text: mark, x: placed.x + placed.w, y: h - border - band / 2, size, weight: 700, align: 'right', colour: ink, maxWidth: placed.w * 0.3 });
  return { width: w, height: h, image: placed, background: style.frame === 'white' ? '#ffffff' : '#0c0e13', shade: null, texts };
}

/** Fit a picture of size iw × ih inside a box, centred, keeping its shape. */
export function fitInside(iw: number, ih: number, box: { x: number; y: number; w: number; h: number }) {
  const s = Math.min(box.w / iw, box.h / ih);
  const w = Math.round(iw * s), h = Math.round(ih * s);
  return { x: Math.round(box.x + (box.w - w) / 2), y: Math.round(box.y + (box.h - h) / 2), w, h };
}
