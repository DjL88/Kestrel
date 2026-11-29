import React from 'react';
import { dragOutlineHandle, maskOutline, nudgeOutlineHandle, type OutlineGeometry, type OutlineHandleId } from '../../../core/maskOutline';
import { hitRadius, nudgeShare, screenScaleOf, separatedOffset, unitFor, visibleOvalHandles, visibleRadius } from '../../../core/outlineHandleScale';
import type { MaskGeometry, MaskGeometryField } from '../contract';
import { STRINGS } from '../strings';

interface Props {
  /** The displayed picture's own pixel size; this layer is drawn inside an SVG whose viewBox is that size. */
  picture: { width: number; height: number };
  name: string;
  geometry: MaskGeometry;
  /** Edge softness, 0 to 100, as the panel shows it. */
  feather: number;
  onChange: (field: MaskGeometryField, value: number) => void;
}

const ARROWS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
};

/**
 * The selected oval or gradient, drawn on the canvas where the renderer applies it (src/core/maskOutline.ts):
 * a solid edge where the effect ends, a dashed edge where it is at full strength, and handles to drag or move with the arrow keys.
 * White lines on a dark halo read on any photograph; no meaning is carried by colour alone.
 */
export default function MaskOutlineLayer({ picture, name, geometry, feather, onChange }: Props) {
  const { width, height } = picture;
  const group = React.useRef<SVGGElement | null>(null);
  /** The handle being dragged, and where inside it the pointer took hold (picture px), so a pushed-out handle does not jump. */
  const dragging = React.useRef<{ id: OutlineHandleId; dx: number; dy: number } | null>(null);
  // Screen pixels per picture pixel, so handles keep a usable on-screen size at every zoom.
  const [screenScale, setScreenScale] = React.useState<number | null>(null);
  const [coarse, setCoarse] = React.useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches);
  const [active, setActive] = React.useState<OutlineHandleId | null>(null);
  const measure = React.useCallback(() => {
    const svg = group.current?.ownerSVGElement;
    if (!svg) return;
    // From the box as laid out and as drawn (a CSS zoom transform counts); the CTM only where that is unavailable,
    // because some engines leave a transform on the outer svg out of getScreenCTM.
    const shown = svg.getBoundingClientRect();
    const slice = (svg.getAttribute('preserveAspectRatio') ?? '').includes('slice');
    let scale = screenScaleOf({ width, height }, { width: svg.clientWidth, height: svg.clientHeight }, shown, slice ? 'slice' : 'meet');
    if (!scale) { const ctm = svg.getScreenCTM(); scale = ctm ? Math.hypot(ctm.a, ctm.b) : null; }
    if (scale && scale > 0) setScreenScale(previous => (!previous || Math.abs(scale! - previous) / previous > 0.005 ? scale : previous));
  }, [width, height]);
  // Every render (the canvas redraws this layer when the zoom changes), and when the box itself is resized.
  React.useLayoutEffect(() => { measure(); });
  React.useEffect(() => {
    const svg = group.current?.ownerSVGElement;
    if (!svg) return;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(svg);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [measure]);
  const shape: OutlineGeometry = geometry;
  const outline = maskOutline(shape, feather / 100, width, height);
  if (!outline) return null;
  const unit = unitFor(screenScale, Math.max(width, height));
  const dot = visibleRadius(unit);
  const grab = hitRadius(unit, coarse);
  // A small oval keeps move and size handles only, so they never sit on each other or hide the shape.
  const shown = outline.kind === 'radial' && screenScale
    ? visibleOvalHandles(outline.rx, outline.ry, screenScale)
    : null;
  const handles = outline.handles
    .filter(handle => !shown || (shown as string[]).includes(handle.id))
    .map(handle => {
      if (outline.kind !== 'radial' || handle.id !== 'width' || !screenScale) return handle;
      // Drawn at least one handle width clear of the centre handle; its drag still measures from the true edge.
      const along = { x: Math.cos((outline.angle * Math.PI) / 180), y: Math.sin((outline.angle * Math.PI) / 180) };
      const distance = separatedOffset(outline.rx * screenScale) * unit;
      return { ...handle, x: outline.cx + along.x * distance, y: outline.cy + along.y * distance };
    });

  const apply = (patch: ReturnType<typeof dragOutlineHandle>) => {
    for (const [field, value] of Object.entries(patch) as Array<[MaskGeometryField, number]>) onChange(field, value);
  };
  const toPicture = (event: React.PointerEvent): { x: number; y: number } | null => {
    const svg = group.current?.ownerSVGElement;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX; point.y = event.clientY;
    const local = point.matrixTransform(ctm.inverse());
    return { x: local.x, y: local.y };
  };
  const handleLabel = (id: OutlineHandleId) => id === 'centre' ? STRINGS.maskCanvas.moveCentre(name)
    : id === 'width' ? STRINGS.maskCanvas.resizeWidth(name)
      : id === 'height' ? STRINGS.maskCanvas.resizeHeight(name)
        : id === 'start' ? STRINGS.maskCanvas.moveStart(name) : STRINGS.maskCanvas.moveEnd(name);

  // Every width and dash is in SCREEN pixels times `unit`. `vector-effect: non-scaling-stroke` does not undo the canvas's
  // CSS zoom (the lines grew to 50 px at 800%), so the picture-pixel size is worked out here from the measured zoom.
  const px = (screen: number) => screen * unit;
  const stroke = (dashed: boolean) => ({
    fill: 'none', strokeDasharray: dashed ? `${px(6)} ${px(5)}` : undefined,
  });
  const haloed = (element: (props: React.SVGProps<SVGElement>) => React.ReactElement, dashed = false, key?: string) => (
    <g key={key}>
      {element({ ...stroke(false), stroke: 'rgba(0,0,0,0.65)', strokeWidth: px(4) } as React.SVGProps<SVGElement>)}
      {element({ ...stroke(dashed), stroke: '#ffffff', strokeWidth: px(1.75) } as React.SVGProps<SVGElement>)}
      {/* While a handle is held or focused the edge also gets a dark dash on the white line, so the state is a pattern, not a colour. */}
      {active && element({ ...stroke(false), stroke: 'rgba(0,0,0,0.85)', strokeWidth: px(1.75), strokeDasharray: `${px(2)} ${px(8)}` } as React.SVGProps<SVGElement>)}
    </g>
  );

  return (
    <g ref={group} data-testid="mask-outline" data-kind={outline.kind} role="group" aria-label={STRINGS.maskCanvas.outline(name)}>
      {outline.kind === 'radial' ? (
        <g transform={`rotate(${outline.angle} ${outline.cx} ${outline.cy})`}>
          {haloed(p => <ellipse cx={outline.cx} cy={outline.cy} rx={outline.rx} ry={outline.ry} {...(p as React.SVGProps<SVGEllipseElement>)} />)}
          {outline.innerRx > 0.5 && haloed(p => <ellipse cx={outline.cx} cy={outline.cy} rx={outline.innerRx} ry={outline.innerRy} {...(p as React.SVGProps<SVGEllipseElement>)} />, true)}
        </g>
      ) : (
        <>
          {outline.lines.map(line => (
            <g key={line.role} data-line={line.role}>
              {haloed(p => <line x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} {...(p as React.SVGProps<SVGLineElement>)} />, line.role !== 'none')}
            </g>
          ))}
          {haloed(p => <line x1={outline.spine.x1} y1={outline.spine.y1} x2={outline.spine.x2} y2={outline.spine.y2} {...(p as React.SVGProps<SVGLineElement>)} />, true)}
        </>
      )}
      {handles.map(handle => (
        <g
          key={handle.id}
          role="button"
          tabIndex={0}
          aria-label={handleLabel(handle.id)}
          data-handle={handle.id}
          className="cursor-grab outline-none"
          style={{ pointerEvents: 'all', touchAction: 'none' }}
          onPointerDown={(event) => {
            // The handle owns this drag: the frame must not start moving the format or the crop.
            event.stopPropagation();
            event.preventDefault();
            (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
            const start = toPicture(event);
            const truth = outline.handles.find(candidate => candidate.id === handle.id) ?? handle;
            dragging.current = { id: handle.id, dx: start ? start.x - truth.x : 0, dy: start ? start.y - truth.y : 0 };
            if (event.pointerType === 'touch' || event.pointerType === 'pen') setCoarse(true); else if (event.pointerType === 'mouse') setCoarse(false);
            setActive(handle.id);
            (event.currentTarget as SVGGElement).focus();
          }}
          onPointerMove={(event) => {
            const held = dragging.current;
            if (!held || held.id !== handle.id) return;
            event.stopPropagation();
            const point = toPicture(event);
            if (point) apply(dragOutlineHandle(shape, handle.id, { x: point.x - held.dx, y: point.y - held.dy }, width, height));
          }}
          onPointerUp={(event) => { event.stopPropagation(); dragging.current = null; setActive(null); }}
          onPointerCancel={() => { dragging.current = null; setActive(null); }}
          onFocus={() => setActive(handle.id)}
          onBlur={() => { if (!dragging.current) setActive(null); }}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            const direction = ARROWS[event.key];
            if (!direction) return;
            event.preventDefault();
            event.stopPropagation();
            apply(nudgeOutlineHandle(shape, handle.id, direction, event.shiftKey, width, height, nudgeShare(screenScale, event.shiftKey, width)));
          }}
        >
          {/* A larger invisible target for touch and imprecise pointers. */}
          <circle cx={handle.x} cy={handle.y} r={grab} fill="transparent" data-hit />
          <circle cx={handle.x} cy={handle.y} r={dot} fill="rgba(0,0,0,0.55)" stroke="#ffffff" strokeWidth={px(2)} data-dot />
          {handle.id === 'centre' && <circle cx={handle.x} cy={handle.y} r={dot * 0.3} fill="#ffffff" />}
          {handle.id === 'end' && <circle cx={handle.x} cy={handle.y} r={dot * 0.45} fill="none" stroke="#ffffff" strokeWidth={px(1.5)} />}
          {/* Held or focused: a ring round the handle, a shape cue and not only a colour change. */}
          {active === handle.id && <circle cx={handle.x} cy={handle.y} r={dot * 1.6} fill="none" stroke="#ffffff" strokeWidth={px(2)} strokeDasharray={`${px(3)} ${px(3)}`} data-active-ring />}
        </g>
      ))}
    </g>
  );
}
