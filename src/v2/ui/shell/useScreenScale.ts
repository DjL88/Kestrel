import React from 'react';
import { screenScaleOf } from '../../../core/outlineHandleScale';

/**
 * Screen pixels per picture pixel for a layer drawn inside the canvas's picture SVG (viewBox = the picture's own size),
 * kept current through zoom, resize and redraws. Measured from the laid-out and drawn box, which counts the canvas's CSS
 * zoom transform; the CTM only where that is unavailable.
 */
export function useScreenScale(group: React.RefObject<SVGGElement | null>, picture: { width: number; height: number }) {
  const { width, height } = picture;
  const [scale, setScale] = React.useState<number | null>(null);
  const measure = React.useCallback(() => {
    const svg = group.current?.ownerSVGElement;
    if (!svg) return;
    const slice = (svg.getAttribute('preserveAspectRatio') ?? '').includes('slice');
    let next = screenScaleOf({ width, height }, { width: svg.clientWidth, height: svg.clientHeight }, svg.getBoundingClientRect(), slice ? 'slice' : 'meet');
    if (!next) { const ctm = svg.getScreenCTM(); next = ctm ? Math.hypot(ctm.a, ctm.b) : null; }
    if (next && next > 0) setScale((previous) => (!previous || Math.abs(next! - previous) / previous > 0.005 ? next : previous));
  }, [group, width, height]);
  React.useLayoutEffect(() => { measure(); });
  React.useEffect(() => {
    const svg = group.current?.ownerSVGElement;
    if (!svg) return;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(svg);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [group, measure]);
  return scale;
}
