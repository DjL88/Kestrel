/**
 * Windowing maths for the Choose grid: fixed square tiles in rows, and only the rows that can be seen (plus a few
 * either side) are rendered, so the grid stays smooth with 5,000 photos. Pure, no DOM.
 */

export interface GridGeometryInput {
  /** Inner width of the scroll container, px. */
  width: number;
  count: number;
  /** Smallest tile edge on a wide screen, px. */
  minTile?: number;
  /** At most this many columns on a wide screen (Choose: 6, so tiles stay big enough to judge at 1440 px). */
  maxColumns?: number;
  gap?: number;
  /** Below this width the grid always has `phoneColumns` columns (owner: 3 on a phone). */
  phoneWidth?: number;
  phoneColumns?: number;
  /** Extra height under the square picture for the tile's words, px. */
  captionHeight?: number;
}

export interface GridGeometry {
  columns: number;
  tileWidth: number;
  rowHeight: number;
  rows: number;
  totalHeight: number;
  gap: number;
}

export function gridGeometry(input: GridGeometryInput): GridGeometry {
  const gap = input.gap ?? 8;
  const minTile = input.minTile ?? 168;
  const phoneWidth = input.phoneWidth ?? 560;
  const caption = input.captionHeight ?? 44;
  const width = Math.max(0, Number.isFinite(input.width) ? input.width : 0);
  const columns = width < phoneWidth
    ? Math.max(1, input.phoneColumns ?? 3)
    : Math.max(1, Math.min(input.maxColumns ?? Infinity, Math.floor((width + gap) / (minTile + gap))));
  const tileWidth = Math.max(1, Math.floor((width - gap * (columns - 1)) / columns));
  const rowHeight = tileWidth + caption + gap;
  const count = Math.max(0, Math.floor(input.count));
  const rows = Math.ceil(count / columns);
  return { columns, tileWidth, rowHeight, rows, totalHeight: Math.max(0, rows * rowHeight - gap), gap };
}

export interface GridWindow {
  firstRow: number;
  /** Exclusive. */
  endRow: number;
  startIndex: number;
  /** Exclusive. */
  endIndex: number;
}

/** The rows to render for a scroll position: visible rows, plus `overscan` rows above and below. */
export function gridWindow(geometry: GridGeometry, scrollTop: number, viewportHeight: number, count: number, overscan = 2): GridWindow {
  if (geometry.rows === 0 || count <= 0) return { firstRow: 0, endRow: 0, startIndex: 0, endIndex: 0 };
  const top = Math.max(0, Number.isFinite(scrollTop) ? scrollTop : 0);
  const height = Math.max(0, Number.isFinite(viewportHeight) ? viewportHeight : 0);
  const visibleFirst = Math.floor(top / geometry.rowHeight);
  const visibleEnd = Math.ceil((top + height) / geometry.rowHeight);
  const firstRow = Math.max(0, Math.min(geometry.rows - 1, visibleFirst - overscan));
  const endRow = Math.max(firstRow + 1, Math.min(geometry.rows, visibleEnd + overscan));
  return {
    firstRow,
    endRow,
    startIndex: firstRow * geometry.columns,
    endIndex: Math.min(count, endRow * geometry.columns),
  };
}

/** Where a tile sits inside the grid's sizer, px. */
export function tilePosition(geometry: GridGeometry, index: number): { top: number; left: number } {
  const row = Math.floor(index / geometry.columns);
  const col = index % geometry.columns;
  return { top: row * geometry.rowHeight, left: col * (geometry.tileWidth + geometry.gap) };
}

/**
 * The scroll position that brings tile `index` fully into view, or null when it is already visible.
 * Used when the keyboard moves the selection.
 */
export function scrollToReveal(geometry: GridGeometry, index: number, scrollTop: number, viewportHeight: number): number | null {
  if (index < 0) return null;
  const { top } = tilePosition(geometry, index);
  const bottom = top + geometry.rowHeight - geometry.gap;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewportHeight) return Math.max(0, bottom - viewportHeight);
  return null;
}
