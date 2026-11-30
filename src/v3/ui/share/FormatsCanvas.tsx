/**
 * Share › Formats: every shape of one photo as a large preview on one canvas (V2's Formats canvas), each at its true
 * aspect and framed round the subject inside the base frame. The canvas pans (drag the empty space) and zooms (wheel,
 * pinch, − / +, Fit all). Drag inside a shape to reframe it, double-click (or R) resets; arrow keys move a focused
 * shape, + and − zoom it. Each shape is ticked to save and has Clean | With overlay versions. On a phone it is one
 * large preview with chips; swipe sideways (or ‹ ›) for the next shape, the only sideways swipe in Share.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { OverlayFacts } from '../../../core/overlayRows';
import { finishOf, type PhotoShare, type ShareVersion } from '../../../core/shareDoc';
import { dragOverride, ratioLabel, type ShareShape } from '../../../core/shareShapes';
import type { ShapeOverride } from '../../../core/v3Framing';
import { Icon } from '../Icons';
import { canvasRows, clampViewZoom, type PhotoBase, type ShapeLayout } from '../sharePlan';
import { T, num, say, type TextKey } from '../text';
import { drawShape, type DrawSource } from './shareDraw';

const PRESET_WORDS: Record<string, TextKey> = {
  frame: 'presetFrame', ig45: 'presetIg45', ig11: 'presetIg11', ig191: 'presetIg191', story: 'presetStory', fb43: 'presetFb43',
  wide169: 'presetWide169', r32: 'presetR32', a4: 'presetA4', a3: 'presetA3',
};

export function shapeName(shape: ShareShape): string {
  if (shape.preset === 'custom') return say('presetCustom', { ratio: ratioLabel(shape.aspect ?? 1) });
  return T[PRESET_WORDS[shape.preset] ?? 'presetFrame'];
}

const FIT_WORDS: Record<string, TextKey> = {
  whole: 'fitShapeWhole', subject: 'fitShapeSubject', tight: 'fitShapeTight', cut: 'fitShapeCut', unsure: 'fitShapeUnsure',
  moved: 'fitShapeMoved', 'moved-cut': 'fitShapeMovedCut',
};

export function sizeWords(layout: ShapeLayout): string {
  const parts = [say('shapePixels', { width: num(layout.output.width), height: num(layout.output.height) })];
  if (layout.border) {
    parts.push(say('shapePhotoInside', { width: num(layout.photoBox.width), height: num(layout.photoBox.height) }));
    if (layout.border.scale < 1) parts.push(T.shapeSmaller);
  } else if (!layout.plan.print) parts.push(T.shapeFullSize);
  if (layout.plan.print) parts.push(say(layout.plan.print.quality === 'sharp' ? 'printSharp' : layout.plan.print.quality === 'good' ? 'printGood' : 'printSoft', { ppi: layout.plan.print.ppi }));
  return parts.join(' · ');
}

export const fitWords = (layout: ShapeLayout) => T[FIT_WORDS[layout.plan.fit] ?? 'fitShapeWhole'];

export interface CanvasProps {
  /** Share › Video's ▶ card ("Also show on the Formats canvas"), placed after the last shape; null when switched off. */
  extra?: ReactNode;
  share: PhotoShare;
  base: PhotoBase;
  layouts: ShapeLayout[];
  source: DrawSource | null;
  facts: OverlayFacts;
  colour: string | null;
  /** Own logos (PNG or SVG data URLs) loaded for drawing. */
  marks: ReadonlyMap<string, HTMLImageElement>;
  focus: string | null;
  phone: boolean;
  onFocus: (shapeId: string) => void;
  onOverride: (shapeId: string, override: ShapeOverride | null) => void;
  onTick: (shapeId: string, on: boolean) => void;
  onVersion: (shapeId: string, version: ShareVersion) => void;
  onRemove: (shapeId: string) => void;
  onAdd: () => void;
}

/** One shape's preview, drawn by the same code as the saved file. */
function ShapePreview({ props, layout, width, height, live }: { props: CanvasProps; layout: ShapeLayout; width: number; height: number; live: ShapeLayout }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const finish = finishOf(props.share, layout.shape.id);
  const overlay = props.share.version[layout.shape.id] === 'overlay';
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !props.source) return;
    const ratio = Math.min(2, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    drawShape(ctx, props.source, props.base, live, finish, props.facts, overlay, props.colour, w / live.output.width, props.marks.get(finish.watermark.imageData ?? '') ?? null);
  }, [props.source, props.base, live, finish, props.facts, overlay, props.colour, props.marks, width, height]);
  if (!props.source) return <div className="v3-share-waiting">{T.sharePreviewWaiting}</div>;
  return <canvas ref={ref} className="v3-share-canvas-img" aria-hidden="true" />;
}

/** A shape card: tick, name and remove above; the preview (drag to reframe); size, framing words and versions below. */
function ShapeCard({ props, layout, width, height }: { props: CanvasProps; layout: ShapeLayout; width: number; height: number }) {
  const { shape } = layout;
  const name = shapeName(shape);
  const ticked = props.share.selected.includes(shape.id);
  const version: ShareVersion = props.share.version[shape.id] === 'overlay' ? 'overlay' : 'clean';
  const [drag, setDrag] = useState<{ x: number; y: number; start: ShapeOverride; now: ShapeOverride } | null>(null);
  const override = drag?.now ?? props.share.overrides[shape.id] ?? null;
  // While dragging, the preview follows the finger at once; the change is one Undo step when it is let go.
  const live = useMemo(() => {
    if (!drag) return layout;
    const fw = layout.plan.frac.x1 - layout.plan.frac.x0, fh = layout.plan.frac.y1 - layout.plan.frac.y0;
    const cx = drag.now.cx, cy = drag.now.cy;
    const dx = cx - (layout.plan.frac.x0 + fw / 2), dy = cy - (layout.plan.frac.y0 + fh / 2);
    const move = (r: typeof layout.photoFrac) => ({ x0: r.x0 + dx, y0: r.y0 + dy, x1: r.x1 + dx, y1: r.y1 + dy });
    return { ...layout, plan: { ...layout.plan, frac: move(layout.plan.frac) }, photoFrac: move(layout.photoFrac) };
  }, [drag, layout]);

  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    props.onFocus(shape.id);
    const start = dragOverride(layout.plan, 0, 0, override?.zoom ?? 1);
    setDrag({ x: event.clientX, y: event.clientY, start, now: start });
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    event.stopPropagation();
    const fw = layout.plan.frac.x1 - layout.plan.frac.x0, fh = layout.plan.frac.y1 - layout.plan.frac.y0;
    // Dragging the photo right shows more of its left: the shape's frame moves the other way.
    const dx = (-(event.clientX - drag.x) / Math.max(1, event.currentTarget.clientWidth)) * fw;
    const dy = (-(event.clientY - drag.y) / Math.max(1, event.currentTarget.clientHeight)) * fh;
    const plan = { frac: { x0: drag.start.cx - fw / 2, y0: drag.start.cy - fh / 2, x1: drag.start.cx + fw / 2, y1: drag.start.cy + fh / 2 } };
    setDrag({ ...drag, now: dragOverride(plan, dx, dy, drag.start.zoom ?? 1) });
  };
  const up = () => {
    if (!drag) return;
    const moved = Math.abs(drag.now.cx - drag.start.cx) > 1e-4 || Math.abs(drag.now.cy - drag.start.cy) > 1e-4;
    if (moved) props.onOverride(shape.id, drag.now);
    setDrag(null);
  };
  const keys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const fw = layout.plan.frac.x1 - layout.plan.frac.x0, fh = layout.plan.frac.y1 - layout.plan.frac.y0;
    const zoom = override?.zoom ?? 1;
    const nudge = (dx: number, dy: number) => props.onOverride(shape.id, dragOverride(layout.plan, dx * fw, dy * fh, zoom));
    switch (event.key) {
      case 'ArrowLeft': nudge(-step, 0); break;
      case 'ArrowRight': nudge(step, 0); break;
      case 'ArrowUp': nudge(0, -step); break;
      case 'ArrowDown': nudge(0, step); break;
      case '+': case '=': props.onOverride(shape.id, { ...dragOverride(layout.plan, 0, 0), zoom: Math.min(8, zoom * 1.25) }); break;
      case '-': case '_': props.onOverride(shape.id, zoom <= 1.01 ? null : { ...dragOverride(layout.plan, 0, 0), zoom: Math.max(1, zoom / 1.25) }); break;
      case 'r': case 'R': if (event.ctrlKey || event.metaKey || event.altKey) return; props.onOverride(shape.id, null); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const focused = props.focus === shape.id;
  return (
    <div className={`v3-share-card${focused ? ' is-focus' : ''}${ticked ? ' is-ticked' : ''}`} data-testid="v3-share-shape" data-shape={shape.id}
      style={{ width: Math.max(width, CARD_MIN_W) }}>
      <div className="v3-share-card-head">
        <label className="v3-check v3-share-tick">
          <input type="checkbox" checked={ticked} onChange={(event) => props.onTick(shape.id, event.currentTarget.checked)} aria-label={say('shapeSave', { name })} />
          <span className="v3-share-card-name">{name}</span>
        </label>
        {shape.id !== 'frame' && (
          <button type="button" className="v3-icon-button v3-share-remove" aria-label={say('shapeRemove', { name })} title={say('shapeRemove', { name })}
            onClick={() => props.onRemove(shape.id)}>✕</button>
        )}
      </div>
      <div
        className="v3-share-photo"
        style={{ width, height }}
        role="group"
        tabIndex={0}
        aria-label={`${name}: ${fitWords(layout)}. ${T.shapeTip}`}
        title={T.shareDragHint}
        data-testid="v3-share-photo"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => setDrag(null)}
        onDoubleClick={() => props.onOverride(shape.id, null)}
        onFocus={() => props.onFocus(shape.id)}
        onKeyDown={keys}
      >
        <ShapePreview props={props} layout={layout} width={width} height={height} live={live} />
      </div>
      <p className="v3-share-card-size">{sizeWords(layout)}</p>
      <p className="v3-share-card-fit" data-testid="v3-share-fit">{fitWords(layout)}</p>
      <div className="v3-share-versions" role="radiogroup" aria-label={say('versionLabel', { name })}>
        {(['clean', 'overlay'] as const).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={version === v} className="v3-share-version"
            onClick={() => props.onVersion(shape.id, v)}>{v === 'clean' ? T.versionClean : T.versionOverlay}</button>
        ))}
      </div>
    </div>
  );
}

const ROW_HEIGHT = 230;
/** A card's words and buttons under or over its photo (name, tick, size, fit, versions), in screen pixels. */
const CARD_CHROME = 150;
/** The narrowest a card is, so its name and buttons fit beside a small photo. */
const CARD_MIN_W = 170;
const CARD_GAP = 24;

export function FormatsCanvas(props: CanvasProps) {
  return props.phone ? <PhoneFormats {...props} /> : <BoardFormats {...props} />;
}

function BoardFormats(props: CanvasProps) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 900, height: 600 });
  const [view, setView] = useState({ zoom: 1, x: 24, y: 24 });
  const pan = useRef<{ x: number; y: number; fromX: number; fromY: number } | null>(null);
  const pinch = useRef(new Map<number, { x: number; y: number }>());

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const read = () => setSize({ width: el.clientWidth || 900, height: el.clientHeight || 600 });
    read();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, []);

  const aspects = props.layouts.map((l) => l.output.width / l.output.height);
  const world = canvasRows(aspects, Math.max(400, size.width - 48), ROW_HEIGHT);
  // Only the photos zoom: each card's words, tick boxes and version buttons stay at their own size (11 px text and
  // 44-48 px targets at every zoom), so the cards are laid out on screen from the photos' zoomed sizes.
  const rows = [...new Set(world.map((s) => s.y))];
  const rowOf = world.map((s) => rows.indexOf(s.y));
  const rowPhotoH = rows.map((_, r) => Math.max(...world.filter((_, i) => rowOf[i] === r).map((s) => s.h)));
  const rowPhotoW = rows.map((_, r) => world.filter((_, i) => rowOf[i] === r).reduce((sum, s) => sum + s.w, 0));
  const rowCount = rows.map((_, r) => rowOf.filter((k) => k === r).length);
  const place = (zoom: number) => {
    const out: { x: number; y: number; w: number; h: number }[] = [];
    let y = 0;
    rows.forEach((_, r) => {
      let x = 0;
      world.forEach((s, i) => {
        if (rowOf[i] !== r) return;
        const w = Math.round(s.w * zoom), h = Math.round(s.h * zoom);
        out[i] = { x, y, w, h };
        x += Math.max(w, CARD_MIN_W) + CARD_GAP;
      });
      y += Math.round(rowPhotoH[r] * zoom) + CARD_CHROME + CARD_GAP;
    });
    return out;
  };
  const spots = place(view.zoom).map((s) => ({ ...s, x: s.x + view.x, y: s.y + view.y }));

  const fitAll = () => {
    const widest = Math.max(1, ...rows.map((_, r) => rowPhotoW[r] / Math.max(1, size.width - 48 - (rowCount[r] - 1) * CARD_GAP)));
    const tall = rowPhotoH.reduce((a, b) => a + b, 0) / Math.max(1, size.height - 48 - rows.length * (CARD_CHROME + CARD_GAP));
    const zoom = clampViewZoom(Math.min(1.6, 1 / widest, 1 / Math.max(1e-6, tall)));
    const laid = place(zoom);
    const contentW = Math.max(1, ...laid.map((s) => s.x + Math.max(s.w, CARD_MIN_W)));
    setView({ zoom, x: Math.max(24, (size.width - contentW) / 2), y: 24 });
  };
  // A new photo or a new shape starts with everything in view.
  const shapeKey = props.layouts.map((l) => l.shape.id).join(' ');
  useEffect(() => { fitAll(); }, [shapeKey, size.width, size.height]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomAt = (factor: number, cx = size.width / 2, cy = size.height / 2) => setView((v) => {
    const zoom = clampViewZoom(v.zoom * factor);
    const k = zoom / v.zoom;
    return { zoom, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
  });

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX - rect.left, event.clientY - rect.top);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });

  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    // Controls on the cards keep their own clicks; only the empty canvas pans.
    if ((event.target as HTMLElement).closest('button, input, label, select, .v3-share-photo')) return;
    pinch.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture(event.pointerId);
    pan.current = { x: event.clientX, y: event.clientY, fromX: view.x, fromY: view.y };
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const points = pinch.current;
    if (points.size === 2 && points.has(event.pointerId)) {
      const [a, b] = [...points.values()];
      const before = Math.hypot(a.x - b.x, a.y - b.y);
      points.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const [c, d] = [...points.values()];
      const after = Math.hypot(c.x - d.x, c.y - d.y);
      if (before > 0) zoomAt(after / before);
      return;
    }
    const from = pan.current;
    if (!from) return;
    setView((v) => ({ ...v, x: from.fromX + event.clientX - from.x, y: from.fromY + event.clientY - from.y }));
  };
  const up = (event: ReactPointerEvent<HTMLDivElement>) => { pinch.current.delete(event.pointerId); pan.current = null; };

  return (
    <div className="v3-share-board">
      <div ref={box} className="v3-share-surface" aria-label={T.shareCanvasLabel} role="region" data-testid="v3-share-canvas"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div className="v3-share-world">
          {props.layouts.map((layout, i) => spots[i] && (
            <div key={layout.shape.id} className="v3-share-spot" style={{ left: spots[i].x, top: spots[i].y, minWidth: CARD_MIN_W }}>
              <ShapeCard props={props} layout={layout} width={spots[i].w} height={spots[i].h} />
            </div>
          ))}
          {props.extra && spots.length > 0 && (() => {
            const last = spots[spots.length - 1];
            return <div className="v3-share-spot" style={{ left: last.x + Math.max(last.w, CARD_MIN_W) + CARD_GAP, top: last.y }}>{props.extra}</div>;
          })()}
        </div>
      </div>
      <div className="v3-share-tools">
        <span className="v3-muted v3-small">{T.shareDragHint}</span>
        <span className="v3-share-tools-gap" />
        <button type="button" className="v3-button v3-small" aria-label={T.shareZoomOut} title={T.shareZoomOut} onClick={() => zoomAt(1 / 1.25)}><Icon name="zoomOut" /></button>
        <span className="v3-share-zoom" aria-live="polite">{say('shareZoomLevel', { value: Math.round(view.zoom * 100) })}</span>
        <button type="button" className="v3-button v3-small" aria-label={T.shareZoomIn} title={T.shareZoomIn} onClick={() => zoomAt(1.25)}><Icon name="zoomIn" /></button>
        <button type="button" className="v3-button v3-small" onClick={fitAll}><Icon name="fit" /><span>{T.shareFitAll}</span></button>
        <button type="button" className="v3-button v3-small" onClick={props.onAdd} data-testid="v3-share-add"><Icon name="add" /><span>{T.shareAddShape}</span></button>
      </div>
    </div>
  );
}

/** Phone: chips for the shapes and one large preview; swipe sideways or ‹ › for the next shape. */
function PhoneFormats(props: CanvasProps) {
  const at = Math.max(0, props.layouts.findIndex((l) => l.shape.id === props.focus));
  const layout = props.layouts[at];
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(340);
  useLayoutEffect(() => { if (box.current) setWidth(box.current.clientWidth || 340); }, []);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const step = (d: number) => { const next = props.layouts[at + d]; if (next) props.onFocus(next.shape.id); };
  if (!layout) return null;
  const aspect = layout.output.width / layout.output.height;
  // The photo first: up to a third of the screen's height, beside the ‹ › buttons.
  const maxH = typeof window === 'undefined' ? 300 : Math.round(window.innerHeight * 0.3);
  const w = Math.max(120, Math.min(width - 2 * 52, Math.round(maxH * aspect))), h = Math.round(w / aspect);
  return (
    <div className="v3-share-phone" ref={box}>
      <div className="v3-share-chips" role="tablist" aria-label={T.shareCanvasLabel}>
        {props.layouts.map((l) => (
          <button key={l.shape.id} type="button" role="tab" aria-selected={l.shape.id === layout.shape.id} className="v3-share-chip"
            onClick={() => props.onFocus(l.shape.id)}>
            {props.share.selected.includes(l.shape.id) ? '✓ ' : ''}{shapeName(l.shape)}
          </button>
        ))}
        <button type="button" className="v3-share-chip" onClick={props.onAdd} data-testid="v3-share-add">+ {T.shareCustomAdd}</button>
        {props.extra}
      </div>
      <div className="v3-share-phone-stage"
        onPointerDown={(event) => { swipe.current = { x: event.clientX, y: event.clientY }; }}
        onPointerUp={(event) => {
          const from = swipe.current; swipe.current = null;
          if (!from) return;
          const dx = event.clientX - from.x, dy = event.clientY - from.y;
          // A swipe starts outside the photo (the photo itself drags to reframe).
          if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && !(event.target as HTMLElement).closest('.v3-share-photo')) step(dx < 0 ? 1 : -1);
        }}>
        <button type="button" className="v3-icon-button" aria-label={T.sharePrevShape} onClick={() => step(-1)} disabled={at === 0}><Icon name="left" /></button>
        <ShapeCard props={props} layout={layout} width={w} height={h} />
        <button type="button" className="v3-icon-button" aria-label={T.shareNextShape} onClick={() => step(1)} disabled={at >= props.layouts.length - 1}><Icon name="right" /></button>
      </div>
      <p className="v3-muted v3-small">{T.sharePhoneHint}</p>
    </div>
  );
}
