/**
 * The windowed photo grid: fixed tile size, and only the rows in view (± 2) are in the page, so 5,000 photos scroll
 * smoothly. The grid is one keyboard stop (a listbox); the arrow keys are handled by the Choose screen.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { V3Photo } from '../contract';
import { gridGeometry, gridWindow, scrollToReveal, tilePosition, type GridGeometry } from './gridWindow';
import { T } from './text';
import { Tile, tileDomId } from './Tile';

export function PhotoGrid({ photos, selectedId, onSelect, onOpen, focusRef, onGeometry, hidden }: {
  photos: readonly V3Photo[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  focusRef: RefObject<HTMLDivElement | null>;
  onGeometry: (geometry: GridGeometry, viewportHeight: number) => void;
  hidden?: boolean;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [scrollTop, setScrollTop] = useState(0);
  const frame = useRef(0);

  useLayoutEffect(() => {
    const element = focusRef.current;
    if (!element) return;
    // clientWidth includes the padding; the tiles sit inside it.
    const measure = () => {
      const style = getComputedStyle(element);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      setSize({ width: Math.max(0, element.clientWidth - padX), height: Math.max(0, element.clientHeight - padY) });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [focusRef, hidden]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // Before the first measurement, assume a modest window so tiles appear at once (and in tests without layout).
  const width = size.width || 960;
  const height = size.height || 800;
  const geometry = useMemo(() => gridGeometry({ width, count: photos.length }), [width, photos.length]);
  useEffect(() => onGeometry(geometry, height), [geometry, height, onGeometry]);
  const view = gridWindow(geometry, scrollTop, height, photos.length);

  const selectedIndex = selectedId ? photos.findIndex((photo) => photo.id === selectedId) : -1;
  useEffect(() => {
    const element = focusRef.current;
    if (!element || selectedIndex < 0) return;
    const next = scrollToReveal(geometry, selectedIndex, element.scrollTop, element.clientHeight || height);
    if (next !== null) element.scrollTop = next;
  }, [selectedIndex, geometry, focusRef, height]);

  const tiles: ReactNode[] = [];
  for (let index = view.startIndex; index < view.endIndex; index += 1) {
    const photo = photos[index];
    const { top, left } = tilePosition(geometry, index);
    tiles.push(
      <Tile key={photo.id} photo={photo} top={top} left={left} width={geometry.tileWidth} height={geometry.rowHeight - geometry.gap}
        selected={photo.id === selectedId} onSelect={onSelect} onOpen={onOpen} />,
    );
  }

  return (
    <div
      ref={focusRef}
      className="v3-grid"
      role="listbox"
      aria-label={T.gridLabel}
      aria-activedescendant={selectedIndex >= 0 && selectedIndex >= view.startIndex && selectedIndex < view.endIndex ? tileDomId(photos[selectedIndex].id) : undefined}
      tabIndex={0}
      hidden={hidden}
      onScroll={(event) => {
        const top = event.currentTarget.scrollTop;
        cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(() => setScrollTop(top));
      }}
    >
      {photos.length === 0
        ? <p className="v3-empty">{T.emptyFilter}</p>
        : <div className="v3-grid-sizer" style={{ height: geometry.totalHeight }}>{tiles}</div>}
    </div>
  );
}
