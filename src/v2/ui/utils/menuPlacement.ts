import { useLayoutEffect, useState, type RefObject } from 'react';

/** Space kept between a menu and the edge of the window, in CSS pixels. */
export const MENU_MARGIN = 8;

/**
 * Where to put a menu opened at a point so all of it is on screen: below and to the right of the point when it fits,
 * above it when there is no room below, left of it when there is no room to the right, and never past an edge. A menu
 * taller than the window starts at the top margin (it scrolls inside its own max-height).
 */
export function placeMenu(at: { x: number; y: number }, size: { width: number; height: number }, viewport: { width: number; height: number }) {
  const maxLeft = Math.max(MENU_MARGIN, viewport.width - size.width - MENU_MARGIN);
  const maxTop = Math.max(MENU_MARGIN, viewport.height - size.height - MENU_MARGIN);
  const left = at.x + size.width + MENU_MARGIN <= viewport.width ? at.x : at.x - size.width;
  const top = at.y + size.height + MENU_MARGIN <= viewport.height ? at.y : at.y - size.height;
  return {
    left: Math.round(Math.min(maxLeft, Math.max(MENU_MARGIN, left))),
    top: Math.round(Math.min(maxTop, Math.max(MENU_MARGIN, top))),
  };
}

/**
 * Measure a menu after it renders and place it on screen with `placeMenu`. Until it is measured the menu is transparent
 * (so it never flashes off the edge) but still focusable, because menus move focus to their first item as they open.
 * `at` null means no menu is open.
 */
export function useMenuPlacement(ref: RefObject<HTMLElement | null>, at: { x: number; y: number } | null) {
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const x = at?.x, y = at?.y;
  useLayoutEffect(() => {
    if (x === undefined || y === undefined) { setPlace(null); return; }
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setPlace(placeMenu({ x, y }, { width: box.width, height: box.height }, { width: window.innerWidth, height: window.innerHeight }));
  }, [ref, x, y]);
  return place && at
    ? { left: place.left, top: place.top }
    : { left: at?.x ?? 0, top: at?.y ?? 0, opacity: 0 };
}
