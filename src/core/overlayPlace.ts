/**
 * InFlight V3 Share: placing, lining up, copying and over-typing the overlay text and the watermark on a shape
 * (owner, 1 Dec 2026: "Copy and paste overlays on the canvas. Custom over-type on the actual image. Drag and snap to
 * position align left etc.").
 *
 * - Snapping while dragging: V2's targets (src/v2/ui/utils/studioMath.ts snapOverlayPosition: the centre, the thirds,
 *   the safe margins measured at the box's edges, and the other overlay's edges, centre and a clean gap beside it),
 *   in fractions of the photo, plus the shape's own safe area (a Story or Reel keeps clear of the app's own buttons).
 *   Each snap reports a guide line and what it lined up with, so the canvas can draw it and say it in words.
 * - Lining up: left / centre / right and top / middle / bottom move only that axis and keep the other.
 * - Nudging: arrow keys move a part by a small step, kept inside the photo.
 * - Copy and paste: the text rows and the watermark (with their look and where they sit, as fractions of the photo,
 *   so the same place on every shape and every photo). The border is left as it is.
 * - Over-typing: the words typed on the photo replace that line's {fields}; a line left as it was keeps its fields.
 *
 * Pure: no DOM. Unit-tested in overlayPlace.test.ts.
 */
import { addRow, drawnRows, MAX_ROWS, NINE_POINTS, readRowsBlock, type NinePoint, type OverlayFacts, type OverlayRowsBlock } from './overlayRows';
import { cleanFinish, cleanWatermark, finishOf, photoShare, type ShareDoc, type ShareFinish, type ShareWatermark } from './shareDoc';
import { presetById, type ShareShape } from './shareShapes';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number) => Math.round(v * 1e4) / 1e4;

/** A box in fractions of the photo (0..1). */
export interface FracBox { left: number; top: number; right: number; bottom: number }

/** Space kept clear at each edge, in fractions of the photo. */
export interface SafeArea { left: number; top: number; right: number; bottom: number }

/** V2's safe margin (8% of the frame, studioMath.ts). */
export const SAFE_MARGIN = 0.08;

/**
 * The safe area of a shape. Tall phone formats (Stories, Reels, Shorts, Status) keep text clear of the app's own name,
 * buttons and caption: about 14% at the top and 20% at the bottom. Everything else keeps V2's 8% margin.
 */
export function safeAreaFor(shape: Pick<ShareShape, 'preset'> | null | undefined): SafeArea {
  const preset = shape ? presetById(shape.preset as never) : undefined;
  // Every tall (9:16) social format: Stories, Reels, Shorts, Status, TikTok and Snapchat all draw their own buttons.
  if (preset?.platform && preset.aspect && preset.aspect < 0.6) return { left: SAFE_MARGIN, right: SAFE_MARGIN, top: 0.14, bottom: 0.2 };
  return { left: SAFE_MARGIN, right: SAFE_MARGIN, top: SAFE_MARGIN, bottom: SAFE_MARGIN };
}

export type GuideKind = 'centre' | 'third' | 'safe' | 'peer';

/** A line to draw while dragging: vertical (`x`) or horizontal (`y`), where, and what it lines up with. */
export interface SnapGuide { axis: 'x' | 'y'; at: number; kind: GuideKind }

export interface SnapInput {
  /** The dragged part's centre, fractions of the photo. */
  x: number;
  y: number;
  /** Half its width and height, fractions of the photo. */
  half: { w: number; h: number };
  /** The other part (text or mark), when it is drawn. */
  peer?: FracBox | null;
  safe?: SafeArea;
  /** Off (the Snap switch, or Alt held): placed exactly where it is let go, kept inside the photo. */
  enabled?: boolean;
  /** How near counts as "at" a target, fractions of the photo. V2 used 3.2%. */
  threshold?: number;
  /** The space to leave beside the other part. */
  gap?: number;
}

export interface SnapResult { x: number; y: number; guides: SnapGuide[] }

/** Where a dragged part goes: snapped to the nearest target on each axis within the threshold, else where it is. */
export function snapPlace(input: SnapInput): SnapResult {
  const hw = clamp(finite(input.half?.w) ? input.half.w : 0, 0, 0.5), hh = clamp(finite(input.half?.h) ? input.half.h : 0, 0, 0.5);
  const x0 = clamp(finite(input.x) ? input.x : 0.5, hw, 1 - hw), y0 = clamp(finite(input.y) ? input.y : 0.5, hh, 1 - hh);
  if (input.enabled === false) return { x: round(x0), y: round(y0), guides: [] };
  const safe = input.safe ?? safeAreaFor(null);
  const threshold = finite(input.threshold) ? input.threshold : 0.032;
  const gap = finite(input.gap) ? input.gap : 0.02;
  // Each target is where the part's CENTRE goes, and the line drawn for it.
  type Target = { centre: number; line: number; kind: GuideKind };
  const xs: Target[] = [
    { centre: 0.5, line: 0.5, kind: 'centre' },
    { centre: 1 / 3, line: 1 / 3, kind: 'third' },
    { centre: 2 / 3, line: 2 / 3, kind: 'third' },
    { centre: safe.left + hw, line: safe.left, kind: 'safe' },
    { centre: 1 - safe.right - hw, line: 1 - safe.right, kind: 'safe' },
  ];
  const ys: Target[] = [
    { centre: 0.5, line: 0.5, kind: 'centre' },
    { centre: 1 / 3, line: 1 / 3, kind: 'third' },
    { centre: 2 / 3, line: 2 / 3, kind: 'third' },
    { centre: safe.top + hh, line: safe.top, kind: 'safe' },
    { centre: 1 - safe.bottom - hh, line: 1 - safe.bottom, kind: 'safe' },
  ];
  const p = input.peer;
  if (p && [p.left, p.right, p.top, p.bottom].every(finite)) {
    xs.push(
      { centre: p.left + hw, line: p.left, kind: 'peer' }, // left edges lined up
      { centre: p.right - hw, line: p.right, kind: 'peer' }, // right edges lined up
      { centre: (p.left + p.right) / 2, line: (p.left + p.right) / 2, kind: 'peer' }, // centres lined up
      { centre: p.right + gap + hw, line: p.right + gap, kind: 'peer' }, // a clean gap beside it
      { centre: p.left - gap - hw, line: p.left - gap, kind: 'peer' },
    );
    ys.push(
      { centre: p.top + hh, line: p.top, kind: 'peer' },
      { centre: p.bottom - hh, line: p.bottom, kind: 'peer' },
      { centre: (p.top + p.bottom) / 2, line: (p.top + p.bottom) / 2, kind: 'peer' },
      { centre: p.bottom + gap + hh, line: p.bottom + gap, kind: 'peer' }, // a clean gap below it
      { centre: p.top - gap - hh, line: p.top - gap, kind: 'peer' },
    );
  }
  const best = (value: number, targets: Target[], lo: number, hi: number): Target | null => {
    let found: Target | null = null, dist = threshold;
    for (const t of targets) {
      if (t.centre < lo - 1e-9 || t.centre > hi + 1e-9) continue;
      const d = Math.abs(t.centre - value);
      // Strictly nearer wins, so the first (centre, then thirds, then margins) wins a tie.
      if (d < dist - 1e-9 || (found === null && d <= dist)) { found = t; dist = d; }
    }
    return found;
  };
  const bx = best(x0, xs, hw, 1 - hw), by = best(y0, ys, hh, 1 - hh);
  const guides: SnapGuide[] = [];
  if (bx) guides.push({ axis: 'x', at: round(bx.line), kind: bx.kind });
  if (by) guides.push({ axis: 'y', at: round(by.line), kind: by.kind });
  return { x: round(bx ? bx.centre : x0), y: round(by ? by.centre : y0), guides };
}

export type HAlign = 'left' | 'centre' | 'right';
export type VAlign = 'top' | 'middle' | 'bottom';

const colOf = (at: NinePoint) => (at.endsWith('left') || at === 'left' ? 0 : at.endsWith('right') || at === 'right' ? 2 : 1);
const rowOf = (at: NinePoint) => (at.startsWith('top') ? 0 : at.startsWith('bottom') ? 2 : 1);
const pointAt = (col: number, row: number): NinePoint => NINE_POINTS[row * 3 + col];

export interface Placement { at: NinePoint; free: { x: number; y: number } | null }

/**
 * Line a part up on one axis and keep the other. On a nine point it moves to the point in that column or row (the
 * drawing keeps its usual margin); when dragged freely, the moved axis goes to the safe margin or the centre.
 * `centre` and `half` are where the part is now (fractions of the photo), for a free part.
 */
export function alignPlace(place: Placement, align: HAlign | VAlign, centre: { x: number; y: number }, half: { w: number; h: number }, safe: SafeArea = safeAreaFor(null)): Placement {
  const horizontal = align === 'left' || align === 'centre' || align === 'right';
  const index = align === 'left' || align === 'top' ? 0 : align === 'right' || align === 'bottom' ? 2 : 1;
  if (!place.free) {
    const at = horizontal ? pointAt(index, rowOf(place.at)) : pointAt(colOf(place.at), index);
    return { at, free: null };
  }
  const hw = clamp(half.w, 0, 0.5), hh = clamp(half.h, 0, 0.5);
  const x = horizontal ? [safe.left + hw, 0.5, 1 - safe.right - hw][index] : place.free.x;
  const y = horizontal ? place.free.y : [safe.top + hh, 0.5, 1 - safe.bottom - hh][index];
  return { at: place.at, free: { x: round(clamp(x, hw, 1 - hw)), y: round(clamp(y, hh, 1 - hh)) } };
}

/** Move a part by (dx, dy), fractions of the photo, from where it is drawn now; it becomes free and stays inside the photo. */
export function nudgePlace(place: Placement, centre: { x: number; y: number }, half: { w: number; h: number }, dx: number, dy: number): Placement {
  const hw = clamp(half.w, 0, 0.5), hh = clamp(half.h, 0, 0.5);
  const x = clamp(centre.x + (finite(dx) ? dx : 0), hw, 1 - hw), y = clamp(centre.y + (finite(dy) ? dy : 0), hh, 1 - hh);
  return { at: place.at, free: { x: round(x), y: round(y) } };
}

// ------------------------------------------------------------------ copy and paste

/** What Copy keeps: the text rows (words, fields, look, box, place) and the watermark (mark, size, ink, place). */
export interface OverlayClip { overlay: OverlayRowsBlock; watermark: ShareWatermark }

export function copyOverlay(finish: ShareFinish): OverlayClip {
  const f = cleanFinish(finish);
  return { overlay: readRowsBlock(f.overlay), watermark: cleanWatermark(f.watermark) };
}

/**
 * Paste onto a finish: its text rows and watermark become the copied ones; its border stays. Places are fractions of the
 * photo, so a block copied from a square sits at the same place on a Story or a print. Fields fill from each photo's
 * own details, so a copy from one photo shows the next photo's camera, date and place.
 */
export function pasteOverlay(finish: ShareFinish, clip: OverlayClip): ShareFinish {
  const f = cleanFinish(finish);
  return cleanFinish({ ...f, overlay: readRowsBlock(clip.overlay), watermark: cleanWatermark(clip.watermark) });
}

/** Change one shape's finish on one photo (a paste or an over-type on the canvas), nothing else. */
export function changeShapeFinish(doc: ShareDoc, photoId: string, shapeId: string, change: (finish: ShareFinish) => ShareFinish): ShareDoc {
  const p = photoShare(doc, photoId);
  if (!p.shapes.some((s) => s.id === shapeId)) return doc;
  return { template: doc.template, photos: { ...doc.photos, [photoId]: { ...p, finish: { ...p.finish, [shapeId]: cleanFinish(change(finishOf(p, shapeId))) } } } };
}

// ------------------------------------------------------------------ typing over the text on the photo

/** The words shown on the photo now, one line per drawn row, for the box typed over it. */
export function shownLines(block: OverlayRowsBlock, facts: OverlayFacts): string[] {
  return drawnRows({ ...block, on: true }, facts).map((r) => r.text);
}

/**
 * The person typed `typed` over the text on the photo (one line per row). A line left as it was keeps its {fields}; a
 * changed line becomes exactly the words typed (they win over the photo's details); a line emptied hides its row (it
 * can be shown again in the panel); extra lines become new rows. The text is turned on.
 */
export function overtypeRows(block: OverlayRowsBlock, facts: OverlayFacts, typed: string): OverlayRowsBlock {
  const clean = readRowsBlock(block);
  const drawn = drawnRows({ ...clean, on: true }, facts);
  const lines = String(typed ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+/g, ' ').trim());
  while (lines.length && !lines[lines.length - 1] && lines.length > drawn.length) lines.pop();
  let next: OverlayRowsBlock = { ...clean, on: true, rows: clean.rows.map((r) => ({ ...r })) };
  drawn.forEach((d, i) => {
    const line = lines[i] ?? '';
    if (line === d.text) return;
    next = { ...next, rows: next.rows.map((r) => (r.id !== d.id ? r : line ? { ...r, text: line, shown: true } : { ...r, shown: false })) };
  });
  for (const line of lines.slice(drawn.length)) {
    if (!line || next.rows.length >= MAX_ROWS) continue;
    next = addRow(next, line, next.rows.length === 0 ? 'title' : 'normal');
  }
  return readRowsBlock({ ...next, on: true });
}
