/**
 * The base frame on the photo while the Frame tab is open: the whole photo shows, outside the frame is dimmed and
 * hatched (never colour alone), with a thirds grid inside and 44 px corner marks. Drawn in the canvas's zoomed layer so
 * it moves with the photo. Dragging is handled by the Frame tab through the canvas's pen hook.
 */
import type { FrameRect } from '../../../core/v3Framing';
import { CanvasLayer } from './CanvasLayer';

export function CropOverlay({ rect, straighten }: { rect: FrameRect; straighten: number }) {
  const pct = (v: number) => `${(v * 100).toFixed(3)}%`;
  const box = { left: pct(rect.x0), top: pct(rect.y0), width: pct(rect.x1 - rect.x0), height: pct(rect.y1 - rect.y0) };
  return (
    <CanvasLayer testId="v3-crop-overlay">
      <svg className="v3-crop-shade" width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 100">
        <defs>
          <pattern id="v3-crop-hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="3" height="3" fill="rgba(0,0,0,0.55)" />
            <line x1="0" y1="0" x2="0" y2="3" stroke="rgba(255,255,255,0.18)" strokeWidth="0.6" />
          </pattern>
        </defs>
        <path fillRule="evenodd" fill="url(#v3-crop-hatch)"
          d={`M0 0H100V100H0Z M${rect.x0 * 100} ${rect.y0 * 100}H${rect.x1 * 100}V${rect.y1 * 100}H${rect.x0 * 100}Z`} />
      </svg>
      <div className="v3-crop-box" style={{ ...box, transform: straighten ? `rotate(${-straighten}deg)` : undefined }} data-testid="v3-crop-box"
        data-rect={[rect.x0, rect.y0, rect.x1, rect.y1].map((v) => v.toFixed(4)).join(',')}>
        <span className="v3-crop-third is-v1" /><span className="v3-crop-third is-v2" />
        <span className="v3-crop-third is-h1" /><span className="v3-crop-third is-h2" />
        <span className="v3-crop-corner is-tl" /><span className="v3-crop-corner is-tr" />
        <span className="v3-crop-corner is-bl" /><span className="v3-crop-corner is-br" />
      </div>
    </CanvasLayer>
  );
}
