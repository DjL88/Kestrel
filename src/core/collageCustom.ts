import {
  collageShapes, MAX_COLLAGE_WINDOWS, MAX_COLLAGE_ZOOM,
  type CollagePage, type CollageSlot, type CollageTemplate,
} from './collage';

/**
 * Free-form collage layouts for Share › Collage. A custom layout is a list of frames on a page, each a rectangle in
 * page percentages (0–100 of the trimmed page width and height, the same units as `CollageSlot`). Rotation is held at 0
 * for now. Frames are moved and resized with snapping to the page edges, centre, margins and the other frames; the
 * snap guides that fired are returned so the editor can draw them. No user-visible text lives here: callers receive keys.
 */

export interface CustomFrame {
  id: string;
  photoId: string | null;
  x: number; y: number; w: number; h: number;
  /** Always 0 in this version; kept so saved layouts survive when rotation arrives. */
  rotation: 0;
  zoom?: number; panX?: number; panY?: number;
}

export interface CustomLayout {
  version: 1;
  /** Page width ÷ height the layout was drawn for. Percentages stay valid on other sizes; this records intent. */
  aspect: number;
  /** Inner margin as a percentage of the page, used as a snap target. */
  margin: number;
  frames: CustomFrame[];
}

export type SnapKind = 'page-edge' | 'page-centre' | 'margin' | 'frame-edge' | 'frame-centre';
export interface SnapGuide {
  axis: 'x' | 'y';
  /** Position of the guide line, in page percent along its axis. */
  at: number;
  kind: SnapKind;
  /** The other frame the guide came from (frame-edge, frame-centre). */
  frameId?: string;
}
export interface SnapOptions {
  /** How close (in page percent) a frame edge or centre must be to a target before it snaps. 0 turns snapping off. */
  threshold?: number;
}
export interface FrameEditResult { layout: CustomLayout; guides: SnapGuide[] }

export const DEFAULT_SNAP_THRESHOLD = 1.5;
export const MIN_FRAME_SIZE = 5;
export const DEFAULT_LAYOUT_MARGIN = 4;
const MAX_MARGIN = 20;
const EPS = 1e-6;

let sequence = 0;
const nextFrameId = () => `frame-${++sequence}-${Date.now().toString(36)}`;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round = (v: number) => Math.round(v * 1e4) / 1e4;

export function emptyCustomLayout(aspect = 1, margin = DEFAULT_LAYOUT_MARGIN): CustomLayout {
  return { version: 1, aspect: finite(aspect) && aspect > 0 ? aspect : 1, margin: clamp(finite(margin) ? margin : DEFAULT_LAYOUT_MARGIN, 0, MAX_MARGIN), frames: [] };
}

/** Keep a rectangle inside the page and at least the minimum size. */
export function containFrame<T extends Pick<CustomFrame, 'x' | 'y' | 'w' | 'h'>>(frame: T): T {
  const w = clamp(finite(frame.w) ? frame.w : MIN_FRAME_SIZE, MIN_FRAME_SIZE, 100);
  const h = clamp(finite(frame.h) ? frame.h : MIN_FRAME_SIZE, MIN_FRAME_SIZE, 100);
  return { ...frame, w, h, x: clamp(finite(frame.x) ? frame.x : 0, 0, 100 - w), y: clamp(finite(frame.y) ? frame.y : 0, 0, 100 - h) };
}

/** Add a frame (new id), kept inside the page. Returns the layout unchanged at the frame limit. */
export function addCustomFrame(layout: CustomLayout, rect: Pick<CustomFrame, 'x' | 'y' | 'w' | 'h'>, photoId: string | null = null): CustomLayout {
  if (layout.frames.length >= MAX_COLLAGE_WINDOWS) return layout;
  return { ...layout, frames: [...layout.frames, containFrame({ id: nextFrameId(), photoId, rotation: 0, x: rect.x, y: rect.y, w: rect.w, h: rect.h })] };
}

/** Only an empty frame can be removed, so a photo placement is never discarded silently. */
export function removeCustomFrame(layout: CustomLayout, id: string): CustomLayout {
  if (!layout.frames.some((f) => f.id === id && f.photoId === null)) return layout;
  return { ...layout, frames: layout.frames.filter((f) => f.id !== id) };
}

export function assignCustomFramePhoto(layout: CustomLayout, id: string, photoId: string | null): CustomLayout {
  return { ...layout, frames: layout.frames.map((f) => {
    if (f.id !== id) return f;
    const { zoom: _z, panX: _x, panY: _y, ...rest } = f;
    return { ...rest, photoId };
  }) };
}

interface Target { at: number; kind: SnapKind; frameId?: string }
function targets(layout: CustomLayout, axis: 'x' | 'y', skipId: string): Target[] {
  const m = layout.margin;
  const list: Target[] = [
    { at: 0, kind: 'page-edge' }, { at: 100, kind: 'page-edge' }, { at: 50, kind: 'page-centre' },
  ];
  if (m > 0) list.push({ at: m, kind: 'margin' }, { at: 100 - m, kind: 'margin' });
  for (const f of layout.frames) {
    if (f.id === skipId) continue;
    const start = axis === 'x' ? f.x : f.y;
    const size = axis === 'x' ? f.w : f.h;
    list.push({ at: start, kind: 'frame-edge', frameId: f.id }, { at: start + size, kind: 'frame-edge', frameId: f.id },
      { at: start + size / 2, kind: 'frame-centre', frameId: f.id });
  }
  return list;
}

/** The nearest target to any of the given probe positions, within the threshold. */
function nearest(probes: number[], list: Target[], threshold: number): { delta: number; target: Target } | null {
  let best: { delta: number; target: Target } | null = null;
  for (const probe of probes) for (const target of list) {
    const delta = target.at - probe;
    if (Math.abs(delta) <= threshold + EPS && (!best || Math.abs(delta) < Math.abs(best.delta) - EPS)) best = { delta, target };
  }
  return best;
}

function guidesAt(axis: 'x' | 'y', positions: number[], list: Target[]): SnapGuide[] {
  const out: SnapGuide[] = [];
  const seen = new Set<string>();
  for (const p of positions) for (const t of list) {
    if (Math.abs(t.at - p) > 1e-3) continue;
    const key = `${t.kind}:${t.frameId ?? ''}:${round(t.at)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ axis, at: round(t.at), kind: t.kind, ...(t.frameId ? { frameId: t.frameId } : {}) });
  }
  return out;
}

function replaceFrame(layout: CustomLayout, frame: CustomFrame): CustomLayout {
  return { ...layout, frames: layout.frames.map((f) => (f.id === frame.id ? frame : f)) };
}

/**
 * Move a frame so its top-left corner is at (x, y), snapping its edges or centre to the nearest target on each axis and
 * keeping it inside the page. Size never changes on a move.
 */
export function moveCustomFrame(layout: CustomLayout, id: string, x: number, y: number, options: SnapOptions = {}): FrameEditResult {
  const frame = layout.frames.find((f) => f.id === id);
  if (!frame || !finite(x) || !finite(y)) return { layout, guides: [] };
  const threshold = Math.max(0, options.threshold ?? DEFAULT_SNAP_THRESHOLD);
  const axisMove = (axis: 'x' | 'y', start: number, size: number) => {
    const list = targets(layout, axis, id);
    let pos = clamp(start, 0, 100 - size);
    if (threshold > 0) {
      const hit = nearest([pos, pos + size / 2, pos + size], list, threshold);
      if (hit) pos = clamp(pos + hit.delta, 0, 100 - size);
    }
    return { pos: round(pos), guides: threshold > 0 ? guidesAt(axis, [pos, pos + size / 2, pos + size], list) : [] };
  };
  const mx = axisMove('x', x, frame.w);
  const my = axisMove('y', y, frame.h);
  return { layout: replaceFrame(layout, { ...frame, x: mx.pos, y: my.pos }), guides: [...mx.guides, ...my.guides] };
}

export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/**
 * Resize a frame by dragging one handle to a page position. Only the dragged edges move and snap; the opposite edges
 * stay put. The frame stays inside the page and at least the minimum size.
 */
export function resizeCustomFrame(layout: CustomLayout, id: string, handle: ResizeHandle, to: { x?: number; y?: number }, options: SnapOptions = {}): FrameEditResult {
  const frame = layout.frames.find((f) => f.id === id);
  if (!frame) return { layout, guides: [] };
  const threshold = Math.max(0, options.threshold ?? DEFAULT_SNAP_THRESHOLD);
  const guides: SnapGuide[] = [];
  let { x, y, w, h } = frame;
  const edge = (axis: 'x' | 'y', value: number, low: number, high: number) => {
    let v = clamp(value, low, high);
    const list = targets(layout, axis, id);
    if (threshold > 0) {
      const hit = nearest([v], list, threshold);
      if (hit && v + hit.delta >= low - EPS && v + hit.delta <= high + EPS) v = clamp(v + hit.delta, low, high);
      guides.push(...guidesAt(axis, [v], list));
    }
    return round(v);
  };
  if (handle.includes('e') && finite(to.x)) w = edge('x', to.x, x + MIN_FRAME_SIZE, 100) - x;
  if (handle.includes('w') && finite(to.x)) { const right = x + w; x = edge('x', to.x, 0, right - MIN_FRAME_SIZE); w = right - x; }
  if (handle.includes('s') && finite(to.y)) h = edge('y', to.y, y + MIN_FRAME_SIZE, 100) - y;
  if (handle.includes('n') && finite(to.y)) { const bottom = y + h; y = edge('y', to.y, 0, bottom - MIN_FRAME_SIZE); h = bottom - y; }
  return { layout: replaceFrame(layout, containFrame({ ...frame, x: round(x), y: round(y), w: round(w), h: round(h) })), guides };
}

/** Keys for what changed when a layout was converted (no silent loss). */
export type ConversionNoteKey = 'collage.custom.rotationReset' | 'collage.custom.clipShapeDropped';

/**
 * Turn any built-in layout into a free-form one for a page of this aspect. Photos are assigned in order; frames without
 * a photo stay empty. Built-in tilt and angled cuts are not supported by custom frames yet, so they are reset and noted.
 */
export function customLayoutFromTemplate(template: CollageTemplate, aspect = 1, photoIds: readonly (string | null)[] = []): { layout: CustomLayout; notes: ConversionNoteKey[] } {
  const slots = collageShapes(template, aspect).map((shape, i) => ({ ...shape, id: nextFrameId(), photoId: photoIds[i] ?? null }));
  return customLayoutFromSlots(slots, aspect);
}

/** Turn an existing collage page (built-in or already custom) into a free-form layout, keeping photos and framing. */
export function customLayoutFromPage(page: Pick<CollagePage, 'slots'>, aspect = 1): { layout: CustomLayout; notes: ConversionNoteKey[] } {
  return customLayoutFromSlots(page.slots, aspect);
}

function customLayoutFromSlots(slots: readonly CollageSlot[], aspect: number): { layout: CustomLayout; notes: ConversionNoteKey[] } {
  const notes = new Set<ConversionNoteKey>();
  const frames = slots.slice(0, MAX_COLLAGE_WINDOWS).map((s): CustomFrame => {
    if (s.angle !== 0) notes.add('collage.custom.rotationReset');
    if (s.clip) notes.add('collage.custom.clipShapeDropped');
    return containFrame({
      id: s.id, photoId: s.photoId, rotation: 0, x: s.x, y: s.y, w: s.width, h: s.height,
      ...(s.zoom !== undefined ? { zoom: s.zoom } : {}), ...(s.panX !== undefined ? { panX: s.panX } : {}), ...(s.panY !== undefined ? { panY: s.panY } : {}),
    });
  });
  return { layout: { ...emptyCustomLayout(aspect), frames }, notes: [...notes] };
}

/** Put a custom layout onto a collage page so the existing editor, preview and export draw it unchanged. */
export function applyCustomLayoutToPage(page: CollagePage, layout: CustomLayout): CollagePage {
  return { ...page, customLayout: true, slots: layout.frames.map((f) => ({
    id: f.id, photoId: f.photoId, x: f.x, y: f.y, width: f.w, height: f.h, angle: 0,
    ...(f.zoom !== undefined ? { zoom: f.zoom } : {}), ...(f.panX !== undefined ? { panX: f.panX } : {}), ...(f.panY !== undefined ? { panY: f.panY } : {}),
  })) };
}

function readFrame(raw: unknown): CustomFrame | null {
  if (!raw || typeof raw !== 'object') return null;
  const f = raw as Record<string, unknown>;
  if (typeof f.id !== 'string' || !f.id || f.id.length > 200) return null;
  if (!(f.photoId === null || (typeof f.photoId === 'string' && f.photoId.length > 0 && f.photoId.length < 200))) return null;
  if (![f.x, f.y, f.w, f.h].every(finite)) return null;
  const [x, y, w, h] = [f.x, f.y, f.w, f.h] as number[];
  if (x < -EPS || y < -EPS || w < MIN_FRAME_SIZE - EPS || h < MIN_FRAME_SIZE - EPS || x + w > 100 + EPS || y + h > 100 + EPS) return null;
  if (f.rotation !== 0) return null;
  if (f.zoom !== undefined && !(finite(f.zoom) && f.zoom >= 1 && f.zoom <= MAX_COLLAGE_ZOOM)) return null;
  if (![f.panX, f.panY].every((v) => v === undefined || (finite(v) && v >= -1 && v <= 1))) return null;
  return {
    id: f.id, photoId: f.photoId as string | null, rotation: 0, x, y, w, h,
    ...(f.zoom !== undefined ? { zoom: f.zoom as number } : {}), ...(f.panX !== undefined ? { panX: f.panX as number } : {}), ...(f.panY !== undefined ? { panY: f.panY as number } : {}),
  };
}

/** Validate a stored layout; anything malformed returns null rather than a partly read layout. */
export function readCustomLayout(raw: unknown): CustomLayout | null {
  if (!raw || typeof raw !== 'object') return null;
  const l = raw as Record<string, unknown>;
  if (l.version !== 1 || !finite(l.aspect) || l.aspect <= 0 || l.aspect > 20 || !finite(l.margin) || l.margin < 0 || l.margin > MAX_MARGIN) return null;
  if (!Array.isArray(l.frames) || l.frames.length > MAX_COLLAGE_WINDOWS) return null;
  const frames = l.frames.map(readFrame);
  if (frames.some((f) => f === null)) return null;
  if (new Set(frames.map((f) => f!.id)).size !== frames.length) return null;
  return { version: 1, aspect: l.aspect, margin: l.margin, frames: frames as CustomFrame[] };
}

export function serialiseCustomLayout(layout: CustomLayout): string {
  return JSON.stringify(layout);
}
export function deserialiseCustomLayout(text: string): CustomLayout | null {
  try { return readCustomLayout(JSON.parse(text)); } catch { return null; }
}

/* ── "Save as my layout" ─────────────────────────────────────────────────────────────────────────────────────────── */

export interface SavedLayout {
  id: string;
  /** The person's own name for it. Stored verbatim; it is their text, not an app string. */
  name: string;
  savedAt: string;
  /** Frames only: a saved layout never carries photo references or framing. */
  layout: CustomLayout;
}
export interface MyLayouts { version: 1; layouts: SavedLayout[] }
export const MAX_MY_LAYOUTS = 50;
export const MAX_LAYOUT_NAME = 80;
export type SaveLayoutResult =
  | { ok: true; library: MyLayouts; saved: SavedLayout }
  | { ok: false; library: MyLayouts; error: 'collage.myLayouts.nameRequired' | 'collage.myLayouts.full' | 'collage.myLayouts.noFrames' };

export const emptyMyLayouts = (): MyLayouts => ({ version: 1, layouts: [] });

/** Strip photos and framing so a saved layout is a reusable shape only. */
export function layoutShapeOnly(layout: CustomLayout): CustomLayout {
  return { ...layout, frames: layout.frames.map((f) => ({ id: f.id, photoId: null, rotation: 0, x: f.x, y: f.y, w: f.w, h: f.h })) };
}

/** Save the layout under a name. The same name (ignoring case) replaces the earlier one rather than duplicating it. */
export function saveAsMyLayout(library: MyLayouts, layout: CustomLayout, name: string, now: Date = new Date()): SaveLayoutResult {
  const trimmed = name.trim().slice(0, MAX_LAYOUT_NAME);
  if (!trimmed) return { ok: false, library, error: 'collage.myLayouts.nameRequired' };
  if (!layout.frames.length) return { ok: false, library, error: 'collage.myLayouts.noFrames' };
  const existing = library.layouts.find((l) => l.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase());
  if (!existing && library.layouts.length >= MAX_MY_LAYOUTS) return { ok: false, library, error: 'collage.myLayouts.full' };
  const saved: SavedLayout = { id: existing?.id ?? `layout-${++sequence}-${now.getTime().toString(36)}`, name: trimmed, savedAt: now.toISOString(), layout: layoutShapeOnly(layout) };
  const layouts = existing ? library.layouts.map((l) => (l.id === existing.id ? saved : l)) : [...library.layouts, saved];
  return { ok: true, library: { version: 1, layouts }, saved };
}

export function deleteMyLayout(library: MyLayouts, id: string): MyLayouts {
  return { ...library, layouts: library.layouts.filter((l) => l.id !== id) };
}

/** Start a page from a saved layout: fresh frame ids so pages never share them; photos are filled in order. */
export function useMyLayout(saved: SavedLayout, photoIds: readonly string[] = []): { layout: CustomLayout; unplaced: string[] } {
  const frames = saved.layout.frames.map((f, i) => ({ ...f, id: nextFrameId(), photoId: photoIds[i] ?? null }));
  return { layout: { ...saved.layout, frames }, unplaced: photoIds.slice(frames.length) };
}

export function readMyLayouts(raw: unknown): MyLayouts {
  if (!raw || typeof raw !== 'object' || (raw as MyLayouts).version !== 1 || !Array.isArray((raw as MyLayouts).layouts)) return emptyMyLayouts();
  const layouts: SavedLayout[] = [];
  for (const item of (raw as MyLayouts).layouts.slice(0, MAX_MY_LAYOUTS)) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.name !== 'string' || !item.name.trim() ||
      item.name.length > MAX_LAYOUT_NAME || typeof item.savedAt !== 'string') continue;
    const layout = readCustomLayout(item.layout);
    if (layout) layouts.push({ id: item.id, name: item.name, savedAt: item.savedAt, layout: layoutShapeOnly(layout) });
  }
  return { version: 1, layouts };
}
