import React from 'react';
import type { TapPoint, TapSelectState } from '../contract';
import { STRINGS } from '../strings';
import { selectSimilarText } from '../../../i18n/areas/selectSimilar';
import { nudgeBrushCursor } from '../utils/brushStroke';

interface Props {
  /** The displayed picture's own pixel size (the SVG viewBox). */
  picture: { width: number; height: number };
  session: NonNullable<TapSelectState['session']>;
  onTap: (tap: TapPoint) => void;
}

/** Alt on its own takes an area away. AltGr (Ctrl and Alt together on Windows) does not. */
const altAlone = (event: { altKey: boolean; ctrlKey: boolean }) => event.altKey && !event.ctrlKey;

/**
 * Tap-to-select on the canvas: a click or tap adds a part (Alt, or Remove mode, takes one away). Taps are given as
 * shares of the framed photo. Each tap is marked with a plus or minus glyph on a dark halo, never by colour alone.
 * For Select similar area, the keyboard taps too (the same pattern as BrushLayer): the arrow keys move a pointer (Shift
 * for bigger steps) and Enter or Space taps there; Alt with Enter takes away. Nothing moves on its own, so reduced motion
 * needs nothing extra. The pack's tap layer is as it was (a click or tap only) until its own keyboard path is checked.
 */
export default function TapSelectLayer({ picture, session, onTap }: Props) {
  const { width, height } = picture;
  const rect = React.useRef<SVGRectElement | null>(null);
  const [unit, setUnit] = React.useState(Math.max(width, height) / 600);
  const [keyboard, setKeyboard] = React.useState<{ x: number; y: number } | null>(null);
  const helpId = React.useId();
  React.useLayoutEffect(() => {
    const ctm = rect.current?.ownerSVGElement?.getScreenCTM();
    const scale = ctm ? Math.hypot(ctm.a, ctm.b) : 0;
    if (scale > 0 && Math.abs(1 / scale - unit) / unit > 0.05) setUnit(1 / scale);
  });
  const busy = session.phase !== 'ready';
  const similar = session.engine === 'similar';
  const r = unit * 8;
  return (
    <g data-testid="tap-select-layer" data-phase={session.phase} data-engine={similar ? 'similar' : 'model'}>
      {similar && <desc id={helpId}>{selectSimilarText.keyboard}</desc>}
      <rect
        ref={rect}
        data-testid="tap-select-target"
        x={0} y={0} width={width} height={height} fill="transparent"
        role="button" tabIndex={similar ? 0 : undefined} aria-label={similar ? selectSimilarText.tapLayer : STRINGS.tapSelect.tapLayer} aria-disabled={busy}
        aria-describedby={similar ? helpId : undefined}
        className={similar ? 'outline-none' : undefined}
        style={{ pointerEvents: 'all', cursor: busy ? 'progress' : 'crosshair', touchAction: 'none' }}
        onPointerDown={(event) => { event.stopPropagation(); event.preventDefault(); }}
        onDoubleClick={(event) => event.stopPropagation()}
        onFocus={similar ? () => setKeyboard((at) => at ?? { x: 0.5, y: 0.5 }) : undefined}
        onBlur={similar ? () => setKeyboard(null) : undefined}
        onKeyDown={!similar ? undefined : (event) => {
          const at = keyboard ?? { x: 0.5, y: 0.5 };
          const moved = nudgeBrushCursor(at, event.key, event.shiftKey);
          if (moved) { event.preventDefault(); event.stopPropagation(); setKeyboard(moved); return; }
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault(); event.stopPropagation();
          // One tap per press: a held key does not repeat taps.
          if (event.repeat || busy) return;
          onTap({ x: at.x, y: at.y, add: !altAlone(event) && session.mode === 'add' });
        }}
        onClick={(event) => {
          event.stopPropagation();
          if (busy) return;
          const svg = rect.current?.ownerSVGElement;
          const ctm = svg?.getScreenCTM();
          if (!svg || !ctm) return;
          const point = svg.createSVGPoint();
          point.x = event.clientX; point.y = event.clientY;
          const local = point.matrixTransform(ctm.inverse());
          if (local.x < 0 || local.y < 0 || local.x > width || local.y > height) return;
          onTap({ x: local.x / width, y: local.y / height, add: !event.altKey && session.mode === 'add' });
        }}
      />
      {session.subjects.flatMap((subject, index) => subject.taps.map((tap, at) => {
        const x = tap.x * width;
        const y = tap.y * height;
        return (
          <g key={`${index}-${at}`} aria-hidden="true" style={{ pointerEvents: 'none' }} opacity={index === session.active ? 1 : 0.6}>
            <circle cx={x} cy={y} r={r} fill="rgba(0,0,0,0.6)" stroke="#ffffff" strokeWidth={1.75} vectorEffect="non-scaling-stroke" />
            <line x1={x - r * 0.5} y1={y} x2={x + r * 0.5} y2={y} stroke="#ffffff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            {tap.add && <line x1={x} y1={y - r * 0.5} x2={x} y2={y + r * 0.5} stroke="#ffffff" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
          </g>
        );
      }))}
      {keyboard && (
        // The keyboard pointer: a dashed ring (a tap mark is solid) with a plus or minus for the mode, white on a dark halo.
        <g data-testid="tap-select-cursor" data-mode={session.mode} aria-hidden="true" style={{ pointerEvents: 'none' }}>
          <circle cx={keyboard.x * width} cy={keyboard.y * height} r={r * 1.6} fill="none" stroke="rgba(0,0,0,0.65)" strokeWidth={4} vectorEffect="non-scaling-stroke" />
          <circle cx={keyboard.x * width} cy={keyboard.y * height} r={r * 1.6} fill="none" stroke="#ffffff" strokeWidth={1.75} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
          <path d={`M ${keyboard.x * width - r * 0.7} ${keyboard.y * height} h ${r * 1.4}${session.mode === 'add' ? ` M ${keyboard.x * width} ${keyboard.y * height - r * 0.7} v ${r * 1.4}` : ''}`}
            stroke="#ffffff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        </g>
      )}
    </g>
  );
}
