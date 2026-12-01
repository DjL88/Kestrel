/**
 * A row of photo buttons that scrolls sideways (a phone's Edit) hides buttons off its edge with no sign they are there
 * (owner's wireframe review: Zoom to eye and Full screen were unreachable). While the row overflows, a "More ›" button
 * sits at its end, always on screen: pressed, it scrolls the row to the buttons out of view; at the end it reads
 * "‹ Back" and scrolls back. Words and a chevron, never a fade alone; no smooth scroll under reduced or calm motion.
 */
import { useEffect, useState, type RefObject } from 'react';
import { useReducedMotion } from './useMedia';
import { T } from './text';

export function ToolRowMore({ row }: { row: RefObject<HTMLElement | null> }) {
  const [state, setState] = useState<{ overflow: boolean; atEnd: boolean }>({ overflow: false, atEnd: false });
  const still = useReducedMotion();
  useEffect(() => {
    const el = row.current;
    if (!el) return undefined;
    const measure = () => {
      const overflow = el.scrollWidth > el.clientWidth + 2;
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
      setState((now) => (now.overflow === overflow && now.atEnd === atEnd ? now : { overflow, atEnd }));
    };
    measure();
    const seen = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    seen?.observe(el);
    for (const child of Array.from(el.children)) seen?.observe(child);
    el.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => { seen?.disconnect(); el.removeEventListener('scroll', measure); window.removeEventListener('resize', measure); };
  }, [row]);
  if (!state.overflow) return null;
  const go = () => {
    const el = row.current;
    if (!el) return;
    // Calm motion (Settings) as well as the system's reduce motion: the shell marks both with data-calm-motion.
    const calm = still || el.closest('[data-calm-motion="true"]') !== null;
    el.scrollTo({ left: state.atEnd ? 0 : el.scrollWidth, behavior: calm ? 'auto' : 'smooth' });
  };
  return (
    <button type="button" className="v3-button v3-row-more" onClick={go} data-testid="v3-tools-more" data-at-end={state.atEnd ? 'yes' : 'no'}
      title={state.atEnd ? T.rowBackTip : T.rowMoreTip} aria-label={state.atEnd ? T.rowBackTip : T.rowMoreTip}>
      {state.atEnd ? <><span aria-hidden="true">‹</span><span>{T.rowBack}</span></> : <><span>{T.rowMore}</span><span aria-hidden="true">›</span></>}
    </button>
  );
}
