import React from 'react';
import { ovalFromDrag, type OvalGeometry } from '../../../core/ovalPlacement';
import { STRINGS } from '../strings';
import { unitFor } from '../../../core/outlineHandleScale';
import { useScreenScale } from './useScreenScale';

export interface PlaceCanvasState {
  /** 'oval': click for a small oval there, or drag to draw one. 'eye': click the eye. */
  mode: 'oval' | 'eye';
  /** What the status line says while this is on. */
  hint: string;
  /** A click or tap: 0 to 1 across the framed photo. */
  onPlace: (at: { x: number; y: number }) => void;
  /** A finished drag (oval mode). */
  onDraw: (oval: OvalGeometry) => void;
  onCancel: () => void;
}

interface Props extends PlaceCanvasState {
  /** The displayed picture's own pixel size; drawn inside an SVG whose viewBox is that size. */
  picture: { width: number; height: number };
}

/** A pointer must travel this far (screen px) before a press is a drag and not a click. */
const DRAG_PX = 6;

/**
 * Lets the person put a mask where they want it: click or tap for a small one there, or (an oval) press and drag to draw
 * it at the size wanted. Mouse, touch and pencil all work. Esc or the Cancel button in the Masks panel leaves it. While it
 * is on, the rectangle over the photo takes the pointer, so the photo does not pan under the drag. The drawn outline is a
 * dark halo with a white dashed line, so it reads on any photograph and is not a colour-only cue.
 */
export default function PlaceLayer({ picture, mode, onPlace, onDraw, onCancel }: Props) {
  const { width, height } = picture;
  const group = React.useRef<SVGGElement | null>(null);
  const screenScale = useScreenScale(group, picture);
  const unit = unitFor(screenScale, Math.max(width, height));
  const [drag, setDrag] = React.useState<{ id: number; from: { x: number; y: number }; to: { x: number; y: number }; fromClient: { x: number; y: number }; moved: boolean } | null>(null);
  const cancel = React.useRef(onCancel);
  cancel.current = onCancel;
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      cancel.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const toPicture = (event: React.PointerEvent): { x: number; y: number } | null => {
    const svg = group.current?.ownerSVGElement;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX; point.y = event.clientY;
    const local = point.matrixTransform(ctm.inverse());
    return { x: local.x / width, y: local.y / height };
  };
  const inside = (p: { x: number; y: number }) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
  const aspect = height / Math.max(1, width);
  const preview = drag?.moved && mode === 'oval' ? ovalFromDrag(drag.from, drag.to, aspect) : null;
  const px = (screen: number) => screen * unit;

  return (
    <g ref={group} data-testid="place-layer" data-mode={mode} role="group" aria-label={mode === 'eye' ? STRINGS.maskPlace.eyeLayer : STRINGS.maskPlace.ovalLayer}>
      <rect x={0} y={0} width={width} height={height} fill="transparent" data-testid="place-surface"
        style={{ pointerEvents: 'all', cursor: 'crosshair', touchAction: 'none' }}
        onPointerDown={(event) => {
          event.stopPropagation();
          event.preventDefault();
          const at = toPicture(event);
          if (!at) return;
          (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
          setDrag({ id: event.pointerId, from: at, to: at, fromClient: { x: event.clientX, y: event.clientY }, moved: false });
        }}
        onPointerMove={(event) => {
          if (!drag || drag.id !== event.pointerId) return;
          event.stopPropagation();
          const at = toPicture(event);
          if (!at) return;
          const moved = drag.moved || Math.hypot(event.clientX - drag.fromClient.x, event.clientY - drag.fromClient.y) >= DRAG_PX;
          setDrag({ ...drag, to: at, moved });
        }}
        onPointerUp={(event) => {
          event.stopPropagation();
          if (!drag || drag.id !== event.pointerId) return;
          const at = toPicture(event) ?? drag.to;
          const oval = drag.moved && mode === 'oval' ? ovalFromDrag(drag.from, at, aspect) : null;
          setDrag(null);
          if (oval) onDraw(oval);
          else if (inside(drag.from)) onPlace(drag.from);
        }}
        onPointerCancel={() => setDrag(null)}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()} />
      {preview && (
        <g data-testid="place-preview" pointerEvents="none" transform={`translate(${preview.cx * width} ${preview.cy * height})`}>
          <ellipse rx={preview.rx * width} ry={preview.ry * width} fill="none" stroke="rgba(0,0,0,0.65)" strokeWidth={px(4)} />
          <ellipse rx={preview.rx * width} ry={preview.ry * width} fill="none" stroke="#ffffff" strokeWidth={px(1.75)} strokeDasharray={`${px(6)} ${px(5)}`} />
        </g>
      )}
    </g>
  );
}
