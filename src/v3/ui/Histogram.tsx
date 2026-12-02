/**
 * The 64-bin luminance histogram at the top of the Edit panel, from the picture on screen, with dashed red, green and
 * blue lines (each a different dash, so they are told apart without colour; a key under it draws each dash with its
 * name) and the clipping said in words. H hides it.
 */
import { useEffect, useMemo, useRef } from 'react';
import type { Rgba } from './checksInput';
import { histogramOf, histogramPath, shareText } from './histogramBins';
import { T, say } from './text';
import { appNumberFormat } from './displayFormat';

const W = 320;
const H = 72;

export function shareSaid(share: number): string {
  const said = shareText(share, (n) => appNumberFormat({ maximumFractionDigits: 1 }).format(n));
  return say(said.key, { value: said.value });
}

export function Histogram({ rgba, open, onToggle, fixed = false, slim = false }: {
  rgba: Rgba | null; open: boolean; onToggle: () => void;
  /** Computer and tablet (owner's vision board, 1 Dec): always shown at the foot of the panel, with no Hide. */
  fixed?: boolean;
  /** A phone's sheet: one slim strip and the clipping words, no key. */
  slim?: boolean;
}) {
  const histogram = useMemo(() => (rgba ? histogramOf(rgba.data, Math.max(1, Math.floor((rgba.width * rgba.height) / 60_000))) : null), [rgba]);
  const box = useRef<HTMLElement>(null);
  // Fixed at the panel's foot it sits over the tool scrolling underneath. The browser does not scroll a focused control
  // that is already inside the panel's view, so a control reached by Tab under the histogram is scrolled clear of it
  // (WCAG 2.4.11, the same as the messages do in Messages.tsx).
  useEffect(() => {
    const el = box.current;
    if (!fixed || !el) return undefined;
    const clear = (event: FocusEvent) => {
      const focused = event.target as HTMLElement | null;
      const body = focused?.closest?.('.v3-dock-body') as HTMLElement | null;
      if (!focused || !body || el.contains(focused) || !body.contains(el)) return;
      const r = focused.getBoundingClientRect(), h = el.getBoundingClientRect();
      if (r.bottom > h.top && r.top < h.bottom) body.scrollTop += r.bottom - h.top + 8;
    };
    document.addEventListener('focusin', clear);
    return () => document.removeEventListener('focusin', clear);
  }, [fixed]);
  return (
    <section ref={box} className={`v3-histogram${fixed ? ' is-fixed' : ''}${slim ? ' is-slim' : ''}`} aria-label={T.histogram} data-testid="v3-histogram">
      {!slim && (
        <div className="v3-histogram-head">
          <h3 className="v3-small-heading">{T.histogram}</h3>
          {!fixed && (
            <button type="button" className="v3-link-button" aria-expanded={open} aria-keyshortcuts="H" onClick={onToggle}>
              {open ? T.histogramHide : T.histogramShow}
            </button>
          )}
        </div>
      )}
      {(open || fixed) && histogram && (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={slim ? 20 : fixed ? 56 : H} role="img" aria-label={T.histogram} preserveAspectRatio="none">
            <polygon points={`0,${H} ${histogramPath(histogram.luma, W, H)} ${W},${H}`} className="v3-histogram-luma" />
            <polyline points={histogramPath(histogram.red, W, H)} className="v3-histogram-line is-red" strokeDasharray="5 3" />
            <polyline points={histogramPath(histogram.green, W, H)} className="v3-histogram-line is-green" strokeDasharray="2 2" />
            <polyline points={histogramPath(histogram.blue, W, H)} className="v3-histogram-line is-blue" strokeDasharray="8 2 2 2" />
          </svg>
          {!slim && <ul className="v3-histogram-key" aria-label={T.histogramKey} data-testid="v3-histogram-key">
            <li><svg width="18" height="10" aria-hidden="true"><rect x="0" y="2" width="18" height="6" className="v3-histogram-luma" /></svg>{T.histogramLuma}</li>
            {([['is-red', '5 3', T.histogramRed], ['is-green', '2 2', T.histogramGreen], ['is-blue', '8 2 2 2', T.histogramBlue]] as const).map(([cls, dash, word]) => (
              <li key={cls}><svg width="18" height="10" aria-hidden="true"><line x1="0" y1="5" x2="18" y2="5" className={`v3-histogram-line ${cls}`} strokeDasharray={dash} /></svg>{word}</li>
            ))}
          </ul>}
          <p className="v3-histogram-words" data-testid="v3-histogram-words">
            <span>{say('histogramShadows', { share: shareSaid(histogram.shadowsClipped) })}</span>
            <span>{say('histogramHighlights', { share: shareSaid(histogram.highlightsClipped) })}</span>
          </p>
        </>
      )}
    </section>
  );
}
