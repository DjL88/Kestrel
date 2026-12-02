/**
 * The Choose grid with groups (parts of the day, subjects): each group is a header line, then its photos in rows of the
 * grid's fixed square tiles. Pure windowing maths, no DOM: only the rows in view (± a few) are put in the page, so
 * 5,000 photos in many groups still scroll smoothly. Photos are numbered in one flat list across the groups, in screen
 * order, so the keyboard moves through them the way they are seen.
 */
import type { GridGeometry } from './gridWindow';

export interface SectionInput { id: string; count: number }

export interface SectionBox {
  id: string;
  /** Top of the header, px. */
  top: number;
  /** Top of the first row of photos, px. */
  rowsTop: number;
  rows: number;
  /** First photo's place in the flat list. */
  start: number;
  count: number;
  /** Bottom of the last row (without the gap after it), px. */
  bottom: number;
}

export interface SectionLayout {
  sections: SectionBox[];
  totalHeight: number;
  total: number;
  geometry: GridGeometry;
  headerHeight: number;
}

/** Space between one group's last row and the next group's header, px. */
export const SECTION_GAP = 12;

export function sectionLayout(input: readonly SectionInput[], geometry: GridGeometry, headerHeight: number): SectionLayout {
  const sections: SectionBox[] = [];
  let top = 0, start = 0;
  const cols = Math.max(1, geometry.columns);
  for (const section of input) {
    const count = Math.max(0, Math.floor(section.count));
    if (count === 0) continue;
    if (sections.length) top += SECTION_GAP;
    const rows = Math.ceil(count / cols);
    const rowsTop = top + headerHeight;
    const bottom = rowsTop + rows * geometry.rowHeight - geometry.gap;
    sections.push({ id: section.id, top, rowsTop, rows, start, count, bottom });
    top = bottom;
    start += count;
  }
  return { sections, totalHeight: Math.max(0, top), total: start, geometry, headerHeight };
}

export interface VisibleSection { section: SectionBox; firstRow: number; endRow: number; startIndex: number; endIndex: number }

/** First section that reaches the given pixel, including its bottom edge. */
function firstSectionReaching(sections: readonly SectionBox[], pixel: number): number {
  let start = 0;
  let end = sections.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (sections[middle].bottom < pixel) start = middle + 1;
    else end = middle;
  }
  return start;
}

/** Each group with rows in view (plus `overscan` rows of the grid's height either side), and which of its rows. */
export function sectionWindow(layout: SectionLayout, scrollTop: number, viewportHeight: number, overscan = 2): VisibleSection[] {
  const { geometry } = layout;
  const pad = overscan * geometry.rowHeight;
  const from = Math.max(0, (Number.isFinite(scrollTop) ? scrollTop : 0) - pad);
  const to = Math.max(0, (Number.isFinite(scrollTop) ? scrollTop : 0)) + Math.max(0, Number.isFinite(viewportHeight) ? viewportHeight : 0) + pad;
  const out: VisibleSection[] = [];
  for (let index = firstSectionReaching(layout.sections, from); index < layout.sections.length; index += 1) {
    const section = layout.sections[index];
    if (section.top > to) break;
    const firstRow = Math.max(0, Math.min(section.rows - 1, Math.floor((from - section.rowsTop) / geometry.rowHeight)));
    const endRow = Math.max(firstRow + 1, Math.min(section.rows, Math.ceil((to - section.rowsTop) / geometry.rowHeight)));
    const cols = Math.max(1, geometry.columns);
    out.push({ section, firstRow, endRow, startIndex: section.start + firstRow * cols, endIndex: Math.min(section.start + section.count, section.start + endRow * cols) });
  }
  return out;
}

/** Which group a photo (by its flat index) is in. */
export function sectionOf(layout: SectionLayout, index: number): number {
  const { sections } = layout;
  let lo = 0, hi = sections.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = sections[mid];
    if (index < s.start) hi = mid - 1;
    else if (index >= s.start + s.count) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** Where a photo sits in the grid, px from the top-left of the whole grid. */
export function tileAt(layout: SectionLayout, index: number): { top: number; left: number } | null {
  const at = sectionOf(layout, index);
  if (at < 0) return null;
  const s = layout.sections[at];
  const cols = Math.max(1, layout.geometry.columns);
  const local = index - s.start;
  const row = Math.floor(local / cols), col = local % cols;
  return { top: s.rowsTop + row * layout.geometry.rowHeight, left: col * (layout.geometry.tileWidth + layout.geometry.gap) };
}

/** The scroll position that brings a photo fully into view (with its group's header when it is in the first row), or null. */
export function revealTile(layout: SectionLayout, index: number, scrollTop: number, viewportHeight: number): number | null {
  const at = tileAt(layout, index);
  if (!at) return null;
  const s = layout.sections[sectionOf(layout, index)];
  const top = at.top === s.rowsTop ? s.top : at.top;
  const bottom = at.top + layout.geometry.rowHeight - layout.geometry.gap;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewportHeight) return Math.max(0, bottom - viewportHeight);
  return null;
}

/** The first photo whose row is at or below a scroll position: which group is "on screen" for the group bar. */
export function firstVisibleIndex(layout: SectionLayout, scrollTop: number): number {
  const section = layout.sections[firstSectionReaching(layout.sections, scrollTop)];
  if (!section) return layout.total - 1;
  const cols = Math.max(1, layout.geometry.columns);
  const row = Math.max(0, Math.floor((scrollTop - section.rowsTop) / layout.geometry.rowHeight));
  return Math.min(section.start + section.count - 1, section.start + row * cols);
}

export type GridMove =
  | { type: 'move'; dx: number; dy: number }
  | { type: 'first' }
  | { type: 'last' }
  | { type: 'page'; direction: 1 | -1 };

/** Visual rows across every group, in order: [section index, row]. */
function rowOf(layout: SectionLayout, index: number): { section: number; row: number; col: number } | null {
  const section = sectionOf(layout, index);
  if (section < 0) return null;
  const cols = Math.max(1, layout.geometry.columns);
  const local = index - layout.sections[section].start;
  return { section, row: Math.floor(local / cols), col: local % cols };
}

/** Step `steps` visual rows up (-) or down (+), crossing group headers, keeping the column where the row is long enough. */
function stepRows(layout: SectionLayout, index: number, steps: number): number {
  const at = rowOf(layout, index);
  if (!at) return index;
  const cols = Math.max(1, layout.geometry.columns);
  let { section, row } = at;
  let left = Math.abs(steps);
  const dir = steps < 0 ? -1 : 1;
  while (left > 0) {
    const s = layout.sections[section];
    if (dir > 0 && row < s.rows - 1) row += 1;
    else if (dir < 0 && row > 0) row -= 1;
    else if (dir > 0 && section < layout.sections.length - 1) { section += 1; row = 0; }
    else if (dir < 0 && section > 0) { section -= 1; row = layout.sections[section].rows - 1; }
    else break;
    left -= 1;
  }
  const s = layout.sections[section];
  const rowStart = s.start + row * cols;
  const rowEnd = Math.min(s.start + s.count, rowStart + cols) - 1;
  return Math.min(rowEnd, rowStart + at.col);
}

/**
 * The new selected photo after a key. -1 (nothing selected) starts at the first photo. Left and right walk the flat
 * list (across groups); up and down move one row on screen, so a short last row of a group never traps the keyboard.
 */
export function moveInSections(layout: SectionLayout, index: number, move: GridMove, pageRows: number): number {
  const last = layout.total - 1;
  if (last < 0) return -1;
  if (index < 0 || index > last) return move.type === 'last' ? last : 0;
  switch (move.type) {
    case 'first': return 0;
    case 'last': return last;
    case 'page': return stepRows(layout, index, move.direction * Math.max(1, pageRows));
    case 'move':
      if (move.dy !== 0) return stepRows(layout, index, move.dy);
      return Math.max(0, Math.min(last, index + move.dx));
    default: return index;
  }
}

/** A swipe must travel at least this far up or down, px (the same reach as the Edit swipe, src/v3/ui/gestures.ts). */
export const UPDOWN_MIN = 56;
export const UPDOWN_RATIO = 1.4;
export const UPDOWN_MAX_MS = 800;

/**
 * Choose's full-screen view on a phone: a quick flick up shows the next photo, down the previous one (spec: up and down
 * change photo; sideways does nothing, and no swipe ever decides). Slow drags, short moves and diagonal ones are ignored.
 */
export function classifyUpDown(dx: number, dy: number, ms: number): 'next' | 'previous' | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !(ms >= 0) || ms > UPDOWN_MAX_MS) return null;
  if (Math.abs(dy) < UPDOWN_MIN || Math.abs(dy) < Math.abs(dx) * UPDOWN_RATIO) return null;
  return dy < 0 ? 'next' : 'previous';
}
