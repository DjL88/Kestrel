/**
 * What the Masks tab draws on the photo, in the canvas's zoomed layer (so it moves with the photo):
 * - the selected area's mask, only when "Show mask" (O) is on: a hatched colour you choose, an outline, or a greyscale
 *   view (never colour alone: the colour view is striped);
 * - the outline of the selected oval or gradient (dashed lines, the gradient's start line solid);
 * - the brush stroke being painted;
 * - while Tap an area is on, each tap so far (a ring with + where it added, − where it took away: shape, not colour)
 *   and the keyboard tap point (a crosshair the arrow keys move).
 * The mask is worked out by the same `effectiveAlpha` the export uses, at a small size, from the picture on screen.
 */
import { useEffect, useMemo, useRef } from 'react';
import { effectiveAlpha, lumaFromRgba8 } from '../../../core/masks';
import type { OvalGeometry } from '../../../core/ovalPlacement';
import type { Mask } from '../../../core/maskTypes';
import type { Rgba } from '../checksInput';
import { OVERLAY_HEX, type OverlayColour, type OverlayStyle } from '../settings';
import { CanvasLayer } from './CanvasLayer';
import { maskContourPath } from '../maskContour';

/**
 * The filled mask guide in striped colour or greyscale. The 50% contour is a separate vector above it.
 */
function overlayPixels(alpha: Float32Array, width: number, height: number, style: Exclude<OverlayStyle, 'outline'>, rgb: [number, number, number]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, o = i * 4;
      const a = alpha[i];
      if (style === 'grey') {
        const v = Math.round(a * 255);
        out[o] = v; out[o + 1] = v; out[o + 2] = v; out[o + 3] = 230;
      } else if (a > 0.02) {
        const stripe = ((x + y) >> 2) % 2 === 0;
        out[o] = rgb[0]; out[o + 1] = rgb[1]; out[o + 2] = rgb[2];
        out[o + 3] = Math.round(a * (stripe ? 200 : 90));
      }
    }
  }
  return out;
}

const hex = (value: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)) as [number, number, number];

export function MaskHandles({ masks, selected, show, style, colour, picture, aspect, stroke, ovalDraft = null, taps = [], tapPoint = null, tapPointLabel = '' }: {
  masks: readonly Mask[];
  selected: Mask | null;
  show: boolean;
  style: OverlayStyle;
  colour: OverlayColour;
  /** The picture on screen, small (for brightness ranges). */
  picture: Rgba | null;
  /** Height over width of the photo. */
  aspect: number;
  /** The stroke being painted, in picture fractions, with its radius in widths of the photo. */
  stroke: { points: { x: number; y: number }[]; radius: number; erase: boolean } | null;
  /** Live bounding-box geometry while redrawing an oval. */
  ovalDraft?: OvalGeometry | null;
  /** Tap an area: the taps so far, in picture fractions. */
  taps?: readonly { x: number; y: number; add: boolean }[];
  /** Tap an area: the keyboard tap point, or null when it is not shown. */
  tapPoint?: { x: number; y: number } | null;
  tapPointLabel?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useMemo(() => {
    const width = picture?.width ?? 256;
    return { width, height: picture?.height ?? Math.max(1, Math.round(width * aspect)) };
  }, [picture, aspect]);
  const luma = useMemo(() => (picture ? lumaFromRgba8(picture.data as Uint8ClampedArray) : undefined), [picture]);
  const alpha = useMemo(() => {
    if (!show || !selected) return null;
    const { width, height } = size;
    return effectiveAlpha({ ...selected, hidden: undefined } as Mask, masks, width, height, {
      aspect: height / width, view: { x: 0, y: 0, w: 1, h: 1 }, ...(luma && luma.length === width * height ? { luma } : {}),
    });
  }, [show, selected, masks, size, luma]);
  useEffect(() => {
    const element = canvas.current;
    if (!element || !alpha || style === 'outline') return;
    const { width, height } = size;
    element.width = width;
    element.height = height;
    const pixels = overlayPixels(alpha, width, height, style, hex(OVERLAY_HEX[colour]));
    element.getContext('2d')?.putImageData(new ImageData(pixels as unknown as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  }, [alpha, size, style, colour]);

  const W = 1000, H = 1000 * aspect;
  const contour = useMemo(() => alpha && style !== 'grey' ? maskContourPath(alpha, size.width, size.height, W, H) : '', [alpha, size, style, W, H]);
  const oval = ovalDraft ?? (selected?.kind === 'radial' ? selected : null);
  const outline = oval ? (
    <ellipse cx={oval.cx * W} cy={oval.cy * H} rx={oval.rx * W} ry={oval.ry * W}
      transform={`rotate(${oval.angle ?? 0} ${oval.cx * W} ${oval.cy * H})`} className="v3-mask-line is-dashed"
      data-testid={ovalDraft ? 'v3-oval-draft' : undefined} />
  ) : selected && selected.kind === 'linear' ? (() => {
    const x1 = selected.x1 * W, y1 = selected.y1 * H, x2 = selected.x2 * W, y2 = selected.y2 * H;
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * 3000, ny = (dx / len) * 3000;
    return (
      <>
        <line x1={x1 - nx} y1={y1 - ny} x2={x1 + nx} y2={y1 + ny} className="v3-mask-line" />
        <line x1={x2 - nx} y1={y2 - ny} x2={x2 + nx} y2={y2 + ny} className="v3-mask-line is-dashed" />
        <line x1={x1} y1={y1} x2={x2} y2={y2} className="v3-mask-line is-dotted" />
      </>
    );
  })() : null;

  return (
    <CanvasLayer testId="v3-mask-layer">
      {show && selected && style !== 'outline' && <canvas ref={canvas} className="v3-mask-overlay" data-style={style} data-testid="v3-mask-overlay" />}
      <svg className="v3-mask-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height="100%">
        {contour && (
          <g data-testid="v3-mask-contour" data-style={style} fill="none" strokeLinecap="round">
            <path d={contour} vectorEffect="non-scaling-stroke" stroke="rgba(0,0,0,0.75)" strokeWidth="3" />
            <path d={contour} vectorEffect="non-scaling-stroke" stroke={OVERLAY_HEX[colour]} strokeWidth="1.5"
              data-testid={style === 'outline' ? 'v3-mask-overlay' : undefined} />
          </g>
        )}
        {outline}
        {stroke && stroke.points.length > 0 && (
          <polyline points={stroke.points.map((p) => `${p.x * W},${p.y * H}`).join(' ')} fill="none"
            className={`v3-mask-stroke${stroke.erase ? ' is-erase' : ''}`} strokeWidth={Math.max(2, stroke.radius * 2 * W)} />
        )}
        {taps.map((tap, n) => {
          const cx = tap.x * W, cy = tap.y * H, r = 12;
          return (
            <g key={n} data-testid="v3-tap-marker" data-add={tap.add ? 'yes' : 'no'}>
              <circle cx={cx} cy={cy} r={r} className={`v3-mask-line${tap.add ? '' : ' is-dashed'}`} />
              <line x1={cx - 6} y1={cy} x2={cx + 6} y2={cy} className="v3-mask-line" />
              {tap.add && <line x1={cx} y1={cy - 6} x2={cx} y2={cy + 6} className="v3-mask-line" />}
            </g>
          );
        })}
        {tapPoint && (
          <g role="img" aria-label={tapPointLabel} data-testid="v3-tap-point">
            <line x1={tapPoint.x * W - 22} y1={tapPoint.y * H} x2={tapPoint.x * W - 6} y2={tapPoint.y * H} className="v3-mask-line" />
            <line x1={tapPoint.x * W + 6} y1={tapPoint.y * H} x2={tapPoint.x * W + 22} y2={tapPoint.y * H} className="v3-mask-line" />
            <line x1={tapPoint.x * W} y1={tapPoint.y * H - 22} x2={tapPoint.x * W} y2={tapPoint.y * H - 6} className="v3-mask-line" />
            <line x1={tapPoint.x * W} y1={tapPoint.y * H + 6} x2={tapPoint.x * W} y2={tapPoint.y * H + 22} className="v3-mask-line" />
          </g>
        )}
      </svg>
    </CanvasLayer>
  );
}
