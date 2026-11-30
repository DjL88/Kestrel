/**
 * The one overlay on the Edit photo (see overlays.ts), and the Share-shape guides. Drawn inside the zoomed layer, so the
 * marks move and scale with the photo. Shapes and dashes carry the meaning, never colour alone; the legend is written in
 * words under the photo by the caller.
 */
import type { PhotoCheck } from '../../core/photoChecks';
import type { SkyClipReport } from '../../core/clippedSky';
import { evidenceCells, shapeCutsSubject, shareShapes, type Box, type OverlayId } from './overlays';

export function CheckOverlay({ overlay, checks, subject, sky, shapes, width, height }: {
  overlay: OverlayId | null;
  checks: readonly PhotoCheck[];
  subject: Box | null;
  sky: SkyClipReport | null;
  shapes: boolean;
  /** The picture's size on screen at fit, px (the layer it is drawn in). */
  width: number;
  height: number;
}) {
  if ((!overlay && !shapes) || !(width > 0) || !(height > 0)) return null;
  const box = (b: Box) => ({ x: b.x * width, y: b.y * height, width: b.w * width, height: b.h * height });
  const check = overlay && overlay !== 'sky' && overlay !== 'subject' && overlay !== 'thirds' ? checks.find((c) => c.id === overlay) : null;
  const grid = check?.evidence ?? (overlay === 'sky' && sky ? { w: sky.blownMap.w, h: sky.blownMap.h, cells: sky.blownMap.cells, style: 'hatched' as const } : null);
  const cells = evidenceCells(grid, overlay === 'sky' ? 32 : 64);
  return (
    <svg className="v3-check-overlay" viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true" data-testid="v3-check-overlay"
      data-overlay={overlay ?? ''} data-shapes={shapes ? 'on' : 'off'}>
      <defs>
        <pattern id="v3-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill="rgba(0,0,0,0.25)" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="#ffffff" strokeWidth="3" />
        </pattern>
      </defs>
      {grid?.style === 'hatched' && cells.map((cell, index) => <rect key={index} {...box(cell)} fill="url(#v3-hatch)" />)}
      {grid?.style === 'dashed-squares' && cells.map((cell, index) => (
        <rect key={index} {...box(cell)} className="v3-mark-line" strokeDasharray="6 4" fill="none" vectorEffect="non-scaling-stroke" />
      ))}
      {overlay === 'subject' && subject && (
        <rect {...box(subject)} className="v3-mark-line is-strong" strokeDasharray="10 6" fill="none" vectorEffect="non-scaling-stroke" />
      )}
      {overlay === 'thirds' && [1, 2].map((k) => (
        <g key={k}>
          <line x1={(width * k) / 3} y1={0} x2={(width * k) / 3} y2={height} className="v3-mark-line" vectorEffect="non-scaling-stroke" />
          <line x1={0} y1={(height * k) / 3} x2={width} y2={(height * k) / 3} className="v3-mark-line" vectorEffect="non-scaling-stroke" />
        </g>
      ))}
      {shapes && shareShapes(width / height, subject).map((shape) => {
        const b = box(shape.box);
        const cuts = shapeCutsSubject(shape, subject);
        return (
          <g key={shape.id} data-shape={shape.id}>
            <rect {...b} className="v3-mark-line is-shape" strokeDasharray="12 6" fill="none" vectorEffect="non-scaling-stroke" />
            <text x={b.x + 6} y={b.y + 16} className="v3-mark-label">{cuts ? `${shape.id} ✂` : shape.id}</text>
          </g>
        );
      })}
    </svg>
  );
}
