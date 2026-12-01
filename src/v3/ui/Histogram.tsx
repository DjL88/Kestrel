/**
 * The 64-bin luminance histogram at the top of the Edit panel, from the picture on screen, with dashed red, green and
 * blue lines (each a different dash, so they are told apart without colour; a key under it draws each dash with its
 * name) and the clipping said in words. H hides it.
 */
import { useMemo } from 'react';
import type { Rgba } from './checksInput';
import { histogramOf, histogramPath, shareText } from './histogramBins';
import { T, say } from './text';

const W = 320;
const H = 72;

export function shareSaid(share: number): string {
  const said = shareText(share, (n) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(n));
  return say(said.key, { value: said.value });
}

export function Histogram({ rgba, open, onToggle }: { rgba: Rgba | null; open: boolean; onToggle: () => void }) {
  const histogram = useMemo(() => (rgba ? histogramOf(rgba.data, Math.max(1, Math.floor((rgba.width * rgba.height) / 60_000))) : null), [rgba]);
  return (
    <section className="v3-histogram" aria-label={T.histogram} data-testid="v3-histogram">
      <div className="v3-histogram-head">
        <h3 className="v3-small-heading">{T.histogram}</h3>
        <button type="button" className="v3-link-button" aria-expanded={open} aria-keyshortcuts="H" onClick={onToggle}>
          {open ? T.histogramHide : T.histogramShow}
        </button>
      </div>
      {open && histogram && (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label={T.histogram} preserveAspectRatio="none">
            <polygon points={`0,${H} ${histogramPath(histogram.luma, W, H)} ${W},${H}`} className="v3-histogram-luma" />
            <polyline points={histogramPath(histogram.red, W, H)} className="v3-histogram-line is-red" strokeDasharray="5 3" />
            <polyline points={histogramPath(histogram.green, W, H)} className="v3-histogram-line is-green" strokeDasharray="2 2" />
            <polyline points={histogramPath(histogram.blue, W, H)} className="v3-histogram-line is-blue" strokeDasharray="8 2 2 2" />
          </svg>
          <ul className="v3-histogram-key" aria-label={T.histogramKey} data-testid="v3-histogram-key">
            <li><svg width="18" height="10" aria-hidden="true"><rect x="0" y="2" width="18" height="6" className="v3-histogram-luma" /></svg>{T.histogramLuma}</li>
            {([['is-red', '5 3', T.histogramRed], ['is-green', '2 2', T.histogramGreen], ['is-blue', '8 2 2 2', T.histogramBlue]] as const).map(([cls, dash, word]) => (
              <li key={cls}><svg width="18" height="10" aria-hidden="true"><line x1="0" y1="5" x2="18" y2="5" className={`v3-histogram-line ${cls}`} strokeDasharray={dash} /></svg>{word}</li>
            ))}
          </ul>
          <p className="v3-histogram-words" data-testid="v3-histogram-words">
            <span>{say('histogramShadows', { share: shareSaid(histogram.shadowsClipped) })}</span>
            <span>{say('histogramHighlights', { share: shareSaid(histogram.highlightsClipped) })}</span>
          </p>
        </>
      )}
    </section>
  );
}
