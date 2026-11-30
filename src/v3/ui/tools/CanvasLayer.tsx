/**
 * A layer drawn inside Edit's photo canvas (the zoomed content), so marks move and zoom with the photo, for the Frame
 * and Masks tabs. The canvas belongs to the Edit stage (P5); this finds its content box and portals into it, so the tabs
 * need no change to the canvas. Nothing here takes pointer events: drags reach the tabs through the canvas's pen hook.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const CANVAS_CONTENT = '[data-testid="v3-edit-canvas"] .v3-canvas-content';

/** The canvas content element, found once it is on the page. */
export function useCanvasContent(): HTMLElement | null {
  const [element, setElement] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let frame = 0;
    const find = () => {
      const found = document.querySelector<HTMLElement>(CANVAS_CONTENT);
      if (found) setElement((now) => (now === found ? now : found));
      else frame = requestAnimationFrame(find);
    };
    find();
    return () => cancelAnimationFrame(frame);
  }, []);
  return element;
}

export function CanvasLayer({ children, testId }: { children: ReactNode; testId?: string }) {
  const element = useCanvasContent();
  if (!element) return null;
  return createPortal(<div className="v3-canvas-layer" aria-hidden="true" data-testid={testId}>{children}</div>, element);
}

/** The canvas content's size on screen (with zoom), for turning a brush size in % of the photo into screen pixels. */
export function contentScreenWidth(): number {
  const element = document.querySelector<HTMLElement>(CANVAS_CONTENT);
  return element ? element.getBoundingClientRect().width : 0;
}
