/**
 * Share › Formats: every shape of one photo as a large preview on one canvas (V2's Formats canvas), each at its true
 * aspect and framed round the subject inside the base frame. The canvas pans (drag the empty space) and zooms (wheel,
 * pinch, − / +, Fit all). Drag inside a shape to reframe it; pinch, Ctrl+scroll or the shape's − / + zoom INSIDE it
 * (never past the photo's own pixels); double-click (or R) resets; arrow keys move a focused shape, + and − zoom it.
 * On the "With overlay" version, drag the text or the mark: it snaps to the nine points, or stays where it is let go. Each shape is ticked to save and has Clean | With overlay versions. On a phone it is one
 * large preview with chips; swipe sideways (or ‹ ›) for the next shape, the only sideways swipe in Share.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { nudgePlace, safeAreaFor, shownLines, snapPlace, type FracBox, type GuideKind, type SnapGuide } from '../../../core/overlayPlace';
import { placeDrop, type NinePoint, type OverlayFacts } from '../../../core/overlayRows';
import { finishOf, MAX_SHARE_SHAPES, type PhotoShare, type ShareFinish, type ShareVersion } from '../../../core/shareDoc';
import { dragOverride, PLATFORM_NAMES, platformFit, platformPixels, presetById, printSizeName, ratioLabel, type ShareShape } from '../../../core/shareShapes';
import type { ShapeOverride } from '../../../core/v3Framing';
import { Icon } from '../Icons';
import { canvasRows, clampViewZoom, layoutShape, type PhotoBase, type ShapeLayout } from '../sharePlan';
import { T, num, say, type TextKey } from '../text';
import { PlatformLogo } from './PlatformLogo';
import { FormatBoardGrip, ZERO_BOARD_OFFSET, type BoardOffset } from './FormatBoardGrip';
import { drawShape, fontsReady, type Box, type DrawnParts, type DrawSource } from './shareDraw';
import './formatActions.css';

const PRESET_WORDS: Record<string, TextKey> = { frame: 'presetFrame', wide169: 'presetWide169', r32: 'presetR32' };

/** A shape's name: "Instagram Portrait 4:5", "Print A2 · 420 × 594 mm", "Print 8 × 10 in", "Custom 5:4". */
export function shapeName(shape: ShareShape): string {
  if (shape.preset === 'custom') return say('presetCustom', { ratio: ratioLabel(shape.aspect ?? 1) });
  const preset = presetById(shape.preset);
  if (preset?.platform && preset.use && preset.aspect) {
    return say('shapeSocial', { platform: PLATFORM_NAMES[preset.platform], use: T[`use${preset.use}` as TextKey], ratio: ratioLabel(preset.aspect) });
  }
  const print = printSizeName(shape.preset);
  if (print) return say('shapePrint', { size: print });
  return T[PRESET_WORDS[shape.preset] ?? 'presetFrame'];
}

/** Give identical-looking copies distinct labels without changing the preset or its export dimensions. */
function nameOnPhoto(shape: ShareShape, shapes: readonly ShareShape[]): string {
  const before = shapes.slice(0, shapes.findIndex((item) => item.id === shape.id));
  const n = 1 + before.filter((item) => item.preset === shape.preset && item.aspect === shape.aspect).length;
  const name = shapeName(shape);
  return n > 1 ? `${name} · ${num(n)}` : name;
}

const FIT_WORDS: Record<string, TextKey> = {
  whole: 'fitShapeWhole', subject: 'fitShapeSubject', tight: 'fitShapeTight', cut: 'fitShapeCut', unsure: 'fitShapeUnsure',
  moved: 'fitShapeMoved', 'moved-cut': 'fitShapeMovedCut',
};

/**
 * A shape's size in words. A social format also always says its platform's size: "Instagram shows about 1,080 × 1,350"
 * while saving full size, or "saved at 1,080 × 1,350 for Instagram" when "At each platform's size" is on (never
 * applied silently, never enlarged).
 */
export function sizeWords(layout: ShapeLayout, platformSize = false): string {
  const preset = presetById(layout.shape.preset);
  const target = preset?.platform ? platformPixels(preset.id) : null;
  const fit = platformSize && target ? platformFit(preset!.id, layout.output) : null;
  if (preset?.platform && fit) {
    return say('shapeAtPlatform', { width: num(fit.width), height: num(fit.height), platform: PLATFORM_NAMES[preset.platform] });
  }
  const parts = [say('shapePixels', { width: num(layout.output.width), height: num(layout.output.height) })];
  if (layout.border) {
    parts.push(say('shapePhotoInside', { width: num(layout.photoBox.width), height: num(layout.photoBox.height) }));
    if (layout.border.scale < 1) parts.push(T.shapeSmaller);
  } else if (!layout.plan.print) parts.push(T.shapeFullSize);
  if (layout.plan.print) parts.push(say(layout.plan.print.quality === 'sharp' ? 'printSharp' : layout.plan.print.quality === 'good' ? 'printGood' : 'printSoft', { ppi: layout.plan.print.ppi }));
  if (preset?.platform && target) parts.push(say('shapePlatformShows', { platform: PLATFORM_NAMES[preset.platform], width: num(target.width), height: num(target.height) }));
  return parts.join(' · ');
}

export const fitWords = (layout: ShapeLayout) => T[FIT_WORDS[layout.plan.fit] ?? 'fitShapeWhole'];

export interface CanvasProps {
  /** Share › Video's ▶ card ("Also show on the Formats canvas"), placed after the last shape; null when switched off. */
  extra?: ReactNode;
  share: PhotoShare;
  boardPhotoId?: string;
  base: PhotoBase;
  layouts: ShapeLayout[];
  source: DrawSource | null;
  facts: OverlayFacts;
  colour: string | null;
  /** Own logos (PNG or SVG data URLs) loaded for drawing. */
  marks: ReadonlyMap<string, HTMLImageElement>;
  focus: string | null;
  phone: boolean;
  /** "At each platform's size" is on: a social format's words say the size it is saved at. */
  platformSize?: boolean;
  onFocus: (shapeId: string) => void;
  editingTargets: readonly string[];
  onToggleEditingTarget: (shapeId: string) => void;
  onOverride: (shapeId: string, override: ShapeOverride | null) => void;
  onTick: (shapeId: string, on: boolean) => void;
  onVersion: (shapeId: string, version: ShareVersion) => void;
  onRemove: (shapeId: string) => void;
  onAdd: () => void;
  onDuplicate: (shapeId: string) => void;
  /** Text or mark dragged on the photo: snapped to a nine point, or placed freely. */
  onPlace: (shapeId: string, what: 'text' | 'mark', place: { at: NinePoint; free: { x: number; y: number } | null }) => void;
  /** Snap while dragging (Share › Snap). Alt held while dragging places freely either way. */
  snap?: boolean;
  /** Ctrl/Cmd+C and Ctrl/Cmd+V on a shape: copy its text and watermark, paste them onto it. */
  onCopy?: (shapeId: string) => void;
  onPaste?: (shapeId: string) => void;
  /** The words typed over the text on the photo (one line per row). */
  onOvertype?: (shapeId: string, typed: string) => void;
  /** "Type on photo" in the panel: open the typing box on this shape (n changes each press). */
  typing?: { shapeId: string; n: number } | null;
  /** Which part was picked or dragged (for the panel's Line up buttons). */
  onPart?: (shapeId: string, part: 'text' | 'mark' | null) => void;
  /** Where the text and mark were drawn on a shape, after each drawing (for Line up). */
  onWhere?: (shapeId: string, where: { text: PartWhere | null; mark: PartWhere | null }) => void;
}

/** Where a part is drawn now, as fractions of the photo: its centre and half size (for Line up and nudges). */
export interface PartWhere { centre: { x: number; y: number }; half: { w: number; h: number } }

const GUIDE_WORDS: Record<GuideKind, TextKey> = { centre: 'guideCentre', third: 'guideThird', safe: 'guideSafe', peer: 'guidePeer' };
/** Each kind of guide has its own line pattern, so they differ without colour: solid, long dash, dots, dash-dot. */
const GUIDE_DASH: Record<GuideKind, string | undefined> = { centre: undefined, third: '8 4', safe: '2 3', peer: '8 3 2 3' };

const fracOf = (b: Box | null, photo: Box): FracBox | null => (b ? {
  left: (b.x - photo.x) / photo.width, top: (b.y - photo.y) / photo.height,
  right: (b.x + b.width - photo.x) / photo.width, bottom: (b.y + b.height - photo.y) / photo.height,
} : null);
const whereOf = (b: Box | null, photo: Box): PartWhere | null => (b ? {
  centre: { x: (b.x + b.width / 2 - photo.x) / photo.width, y: (b.y + b.height / 2 - photo.y) / photo.height },
  half: { w: b.width / 2 / photo.width, h: b.height / 2 / photo.height },
} : null);

/** The guide lines while a part is dragged: drawn on the photo only during the drag, gone when it is let go. */
function Guides({ guides, photo }: { guides: readonly SnapGuide[]; photo: Box }) {
  if (!guides.length) return null;
  return (
    <svg className="v3-share-guides" aria-hidden="true" data-testid="v3-share-guides" data-kinds={guides.map((g) => g.kind).join(' ')}>
      {guides.map((g, i) => {
        const x = photo.x + g.at * photo.width, y = photo.y + g.at * photo.height;
        const line = g.axis === 'x' ? { x1: x, x2: x, y1: photo.y, y2: photo.y + photo.height } : { x1: photo.x, x2: photo.x + photo.width, y1: y, y2: y };
        return (
          <g key={i}>
            {/* A dark under-stroke and a light stroke over it: seen on any photo. */}
            <line {...line} stroke="rgba(0,0,0,0.6)" strokeWidth={3} strokeDasharray={GUIDE_DASH[g.kind]} />
            <line {...line} stroke="#ffffff" strokeWidth={1} strokeDasharray={GUIDE_DASH[g.kind]} />
          </g>
        );
      })}
    </svg>
  );
}

/** One shape's preview, drawn by the same code as the saved file. Reports where its text and mark went (CSS pixels). */
function ShapePreview({ props, width, height, live, finish, onParts }: {
  props: CanvasProps; width: number; height: number; live: ShapeLayout; finish: ShareFinish; onParts: (parts: DrawnParts | null) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const overlay = props.share.version[live.shape.id] === 'overlay';
  const [fontsTick, setFontsTick] = useState(0);
  // The bundled fonts load on first use; the preview draws again once they are in, so it matches the file.
  const fontKey = finish.overlay.rows.map((r) => `${r.font ?? ''}${r.weight ?? ''}${r.style}`).join() + (finish.watermark.font ?? '');
  useEffect(() => { let on = true; void fontsReady([finish]).then(() => { if (on) setFontsTick((n) => n + 1); }); return () => { on = false; }; }, [fontKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !props.source) return;
    const ratio = Math.min(2, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const parts = drawShape(ctx, props.source, props.base, live, finish, props.facts, overlay, props.colour, w / live.output.width, props.marks.get(finish.watermark.imageData ?? '') ?? null);
    const k = width / w;
    const css = (b: Box | null) => (b ? { x: b.x * k, y: b.y * k, width: b.width * k, height: b.height * k } : null);
    onParts({ text: css(parts.text), mark: css(parts.mark), photo: css(parts.photo)! });
  }, [props.source, props.base, live, finish, props.facts, overlay, props.colour, props.marks, width, height, fontsTick, onParts]);
  if (!props.source) return <div className="v3-share-waiting">{T.sharePreviewWaiting}</div>;
  return <canvas ref={ref} className="v3-share-canvas-img" aria-hidden="true" />;
}

const inside = (b: Box | null, x: number, y: number) => !!b && x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height;
const MAX_SHAPE_ZOOM = 8;

type Gesture =
  | { kind: 'frame'; x: number; y: number; start: ShapeOverride; now: ShapeOverride }
  | { kind: 'pinch'; dist: number; start: ShapeOverride; now: ShapeOverride }
  | { kind: 'text' | 'mark'; x: number; y: number; box: Box; photo: Box; dx: number; dy: number; peer: FracBox | null; snapped: { x: number; y: number } | null; guides: SnapGuide[]; free: boolean };

/** A shape card: tick, name and remove above; the preview (drag to reframe, pinch or Ctrl+scroll to zoom, drag text); size, framing words, zoom and versions below. */
function ShapeCard({ props, layout, width, height, grip }: { props: CanvasProps; layout: ShapeLayout; width: number; height: number; grip?: ReactNode }) {
  const { shape } = layout;
  const name = nameOnPhoto(shape, props.share.shapes);
  const ticked = props.share.selected.includes(shape.id);
  const editingTarget = props.editingTargets.includes(shape.id);
  const version: ShareVersion = props.share.version[shape.id] === 'overlay' ? 'overlay' : 'clean';
  const finish = useMemo(() => finishOf(props.share, shape.id), [props.share, shape.id]);
  const saved = props.share.overrides[shape.id] ?? null;
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [wheelZoom, setWheelZoom] = useState<ShapeOverride | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const parts = useRef<DrawnParts | null>(null);
  const report = useRef(props.onWhere);
  report.current = props.onWhere;
  const onParts = useCallback((p: DrawnParts | null) => {
    parts.current = p;
    if (p) report.current?.(shape.id, { text: whereOf(p.text, p.photo), mark: whereOf(p.mark, p.photo) });
  }, [shape.id]);
  const photoEl = useRef<HTMLDivElement>(null);
  const here = (): ShapeOverride => dragOverride(layout.plan, 0, 0, saved?.zoom ?? 1);
  const zoomOf = saved?.zoom ?? 1;
  const safe = useMemo(() => safeAreaFor(shape), [shape]);
  /** The part picked for the arrow keys (T or W, or a click on it). */
  const [part, setPart] = useState<'text' | 'mark' | null>(null);
  /** The box typed over the text on the photo, while it is open: where it sits (CSS pixels) and its words. */
  const [editing, setEditing] = useState<{ box: Box; text: string; size: number } | null>(null);
  const [said, setSaid] = useState('');
  const pick = (next: 'text' | 'mark' | null) => {
    setPart(next);
    props.onPart?.(shape.id, next);
    setSaid(next ? say('partPicked', { part: next === 'text' ? T.partText : T.partMark }) : '');
  };
  // The panel's "Type on photo": open the typing box once this shape has drawn.
  const openTyping = () => {
    const p = parts.current;
    if (!p) return;
    const lines = shownLines(finish.overlay, props.facts);
    const box = p.text ?? { x: p.photo.x + p.photo.width * safe.left, y: p.photo.y + p.photo.height * (1 - safe.bottom) - Math.max(28, p.photo.height * 0.12), width: p.photo.width * 0.6, height: Math.max(28, p.photo.height * 0.12) };
    const size = Math.max(11, Math.min(28, (box.height / Math.max(1, lines.length)) * 0.62));
    typingOpen.current = true;
    setEditing({ box, text: lines.join('\n'), size });
  };
  const typingN = props.typing && props.typing.shapeId === shape.id ? props.typing.n : 0;
  useEffect(() => {
    if (!typingN) return undefined;
    // Wait a frame so the "With overlay" version has drawn where the text is.
    const id = requestAnimationFrame(() => openTyping());
    return () => cancelAnimationFrame(id);
  }, [typingN]); // eslint-disable-line react-hooks/exhaustive-deps
  const typingOpen = useRef(false);
  useEffect(() => { typingOpen.current = !!editing; }, [editing]);
  const finishTyping = (keep: boolean, text: string) => {
    // Once only: Enter or Esc closes the box, and the blur that follows its removal is not a second change.
    if (!typingOpen.current) return;
    typingOpen.current = false;
    setEditing(null);
    if (keep) props.onOvertype?.(shape.id, text);
    photoEl.current?.focus();
  };

  const override = gesture && (gesture.kind === 'frame' || gesture.kind === 'pinch') ? gesture.now : wheelZoom ?? saved;
  // While a finger or the wheel moves, the preview follows at once; the change is one Undo step when it is let go.
  const live = useMemo(() => {
    if (override === saved) return layout;
    return layoutShape(shape, props.base, override, finish) ?? layout;
  }, [override, saved, layout, shape, props.base, finish]);
  // Dragged text or mark: drawn where the finger is, kept inside the photo.
  const liveFinish = useMemo((): ShareFinish => {
    if (!gesture || (gesture.kind !== 'text' && gesture.kind !== 'mark')) return finish;
    const { box, photo, dx, dy } = gesture;
    const x = (box.x + dx + box.width / 2 - photo.x) / photo.width, y = (box.y + dy + box.height / 2 - photo.y) / photo.height;
    const free = gesture.snapped ?? { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
    return gesture.kind === 'text' ? { ...finish, overlay: { ...finish.overlay, free } } : { ...finish, watermark: { ...finish.watermark, free } };
  }, [gesture, finish]);

  const zoomTo = (zoom: number, commit: boolean) => {
    const z = Math.min(MAX_SHAPE_ZOOM, Math.max(1, zoom));
    const next = z <= 1.001 && !saved ? null : { ...here(), zoom: Math.round(z * 1000) / 1000 };
    if (commit) props.onOverride(shape.id, next);
    return next;
  };

  // Ctrl (or ⌘) + scroll zooms inside the shape; a plain scroll is left to the canvas. Committed when the wheel rests.
  const wheelCommit = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelState = useRef<ShapeOverride | null>(null);
  useEffect(() => {
    const el = photoEl.current;
    if (!el) return undefined;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      const from = wheelState.current?.zoom ?? saved?.zoom ?? 1;
      const z = Math.min(MAX_SHAPE_ZOOM, Math.max(1, from * Math.exp(-event.deltaY * 0.002)));
      const next = { ...(wheelState.current ?? here()), zoom: Math.round(z * 1000) / 1000 };
      wheelState.current = next;
      setWheelZoom(next);
      if (wheelCommit.current) clearTimeout(wheelCommit.current);
      wheelCommit.current = setTimeout(() => {
        const done = wheelState.current;
        wheelState.current = null;
        setWheelZoom(null);
        if (done) props.onOverride(shape.id, done.zoom && done.zoom <= 1.001 && !saved ? null : done);
      }, 350);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });
  useEffect(() => () => { if (wheelCommit.current) clearTimeout(wheelCommit.current); }, []);

  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    // The typing box keeps its own clicks (placing the caret, selecting words).
    if ((event.target as HTMLElement).closest('textarea')) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    props.onFocus(shape.id);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const start = gesture && (gesture.kind === 'frame' || gesture.kind === 'pinch') ? gesture.start : here();
      setGesture({ kind: 'pinch', dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), start, now: start });
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left, py = event.clientY - rect.top;
    const p = parts.current;
    if (version === 'overlay' && p) {
      // The mark is on top of the text, so it is picked first.
      const which = inside(p.mark, px, py) ? 'mark' : inside(p.text, px, py) ? 'text' : null;
      if (which) {
        const box = which === 'mark' ? p.mark! : p.text!;
        setGesture({ kind: which, x: event.clientX, y: event.clientY, box, photo: p.photo, dx: 0, dy: 0, peer: fracOf(which === 'mark' ? p.text : p.mark, p.photo), snapped: null, guides: [], free: false });
        return;
      }
      if (part) pick(null);
    }
    const start = here();
    setGesture({ kind: 'frame', x: event.clientX, y: event.clientY, start, now: start });
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!gesture) return;
    event.stopPropagation();
    if (gesture.kind === 'pinch') {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const z = (gesture.start.zoom ?? 1) * (Math.hypot(a.x - b.x, a.y - b.y) / gesture.dist);
      setGesture({ ...gesture, now: { ...gesture.start, zoom: Math.min(MAX_SHAPE_ZOOM, Math.max(1, Math.round(z * 1000) / 1000)) } });
      return;
    }
    if (gesture.kind === 'text' || gesture.kind === 'mark') {
      const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
      const { box, photo } = gesture;
      const free = event.altKey || props.snap === false;
      const snap = snapPlace({
        x: (box.x + dx + box.width / 2 - photo.x) / photo.width, y: (box.y + dy + box.height / 2 - photo.y) / photo.height,
        half: { w: box.width / 2 / photo.width, h: box.height / 2 / photo.height }, peer: gesture.peer, safe, enabled: !free,
      });
      setGesture({ ...gesture, dx, dy, snapped: { x: snap.x, y: snap.y }, guides: snap.guides, free });
      return;
    }
    if (gesture.kind !== 'frame') return;
    const fw = live.plan.frac.x1 - live.plan.frac.x0, fh = live.plan.frac.y1 - live.plan.frac.y0;
    // Dragging the photo right shows more of its left: the shape's frame moves the other way.
    const dx = (-(event.clientX - gesture.x) / Math.max(1, event.currentTarget.clientWidth)) * fw;
    const dy = (-(event.clientY - gesture.y) / Math.max(1, event.currentTarget.clientHeight)) * fh;
    const plan = { frac: { x0: gesture.start.cx - fw / 2, y0: gesture.start.cy - fh / 2, x1: gesture.start.cx + fw / 2, y1: gesture.start.cy + fh / 2 } };
    setGesture({ ...gesture, now: dragOverride(plan, dx, dy, gesture.start.zoom ?? 1) });
  };
  const up = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (!gesture) return;
    if (gesture.kind === 'pinch') {
      // One finger left after a pinch: the zoom is kept and the finger does nothing more until lifted.
      if (Math.abs((gesture.now.zoom ?? 1) - (gesture.start.zoom ?? 1)) > 1e-3) props.onOverride(shape.id, gesture.now.zoom && gesture.now.zoom <= 1.001 && !saved ? null : gesture.now);
      setGesture(null);
      return;
    }
    if (gesture.kind === 'text' || gesture.kind === 'mark') {
      const { box, photo, dx, dy } = gesture;
      if (Math.hypot(dx, dy) > 3) {
        const raw = { x: (box.x + dx + box.width / 2 - photo.x) / photo.width, y: (box.y + dy + box.height / 2 - photo.y) / photo.height };
        const at = gesture.snapped ?? raw;
        // Snapped: a drop on a nine point is kept as that point; free (Snap off or Alt): exactly where it was let go.
        props.onPlace(shape.id, gesture.kind, placeDrop(at.x, at.y, { w: box.width / 2 / photo.width, h: box.height / 2 / photo.height }, 0.04, gesture.free ? -1 : 0.02));
        pick(gesture.kind);
        // Said in words too, so a snap is never shown by a line alone.
        if (gesture.guides.length) setSaid(say('snappedTo', { lines: [...new Set(gesture.guides.map((g) => T[GUIDE_WORDS[g.kind]]))].join(', ') }));
      } else if (gesture.kind === 'text') {
        // A click (no drag) on the text: type over it, there on the photo.
        setPart('text');
        openTyping();
      } else {
        pick('mark');
      }
      setGesture(null);
      return;
    }
    if (gesture.kind !== 'frame') { setGesture(null); return; }
    const moved = Math.abs(gesture.now.cx - gesture.start.cx) > 1e-4 || Math.abs(gesture.now.cy - gesture.start.cy) > 1e-4;
    if (moved) props.onOverride(shape.id, gesture.now);
    setGesture(null);
  };
  const keys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('textarea')) return;
    const mod = event.ctrlKey || event.metaKey;
    const done = () => { event.preventDefault(); event.stopPropagation(); };
    if (mod && !event.altKey && (event.key === 'c' || event.key === 'C')) { props.onCopy?.(shape.id); done(); return; }
    if (mod && !event.altKey && (event.key === 'v' || event.key === 'V')) { props.onPaste?.(shape.id); done(); return; }
    if (version === 'overlay' && !mod && !event.altKey) {
      const p = parts.current;
      if ((event.key === 't' || event.key === 'T') && p?.text) { pick('text'); done(); return; }
      if ((event.key === 'w' || event.key === 'W') && p?.mark) { pick('mark'); done(); return; }
      if (event.key === 'Escape' && part) { pick(null); done(); return; }
      if (event.key === 'Enter' && (part === 'text' || !part)) { setPart('text'); openTyping(); done(); return; }
      const box = part && p ? (part === 'text' ? p.text : p.mark) : null;
      const where = box && p ? whereOf(box, p.photo) : null;
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (part && where && arrows[event.key]) {
        // A picked part moves by 1% of the photo (Shift: 5%), and stays where it is put.
        const k = event.shiftKey ? 0.05 : 0.01;
        const [ax, ay] = arrows[event.key];
        const now = part === 'text' ? { at: finish.overlay.at, free: finish.overlay.free ?? null } : { at: finish.watermark.at, free: finish.watermark.free ?? null };
        props.onPlace(shape.id, part, nudgePlace(now, where.centre, where.half, ax * k, ay * k));
        done();
        return;
      }
    }
    const step = event.shiftKey ? 0.1 : 0.02;
    const fw = layout.plan.frac.x1 - layout.plan.frac.x0, fh = layout.plan.frac.y1 - layout.plan.frac.y0;
    const nudge = (dx: number, dy: number) => props.onOverride(shape.id, dragOverride(layout.plan, dx * fw, dy * fh, zoomOf));
    switch (event.key) {
      case 'ArrowLeft': nudge(-step, 0); break;
      case 'ArrowRight': nudge(step, 0); break;
      case 'ArrowUp': nudge(0, -step); break;
      case 'ArrowDown': nudge(0, step); break;
      case '+': case '=': zoomTo(zoomOf * 1.25, true); break;
      case '-': case '_': zoomTo(zoomOf / 1.25, true); break;
      case 'r': case 'R': if (event.ctrlKey || event.metaKey || event.altKey) return; props.onOverride(shape.id, null); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const focused = props.focus === shape.id;
  const shownZoom = override?.zoom ?? 1;
  return (
    <div className={`v3-share-card${focused ? ' is-focus' : ''}${ticked ? ' is-ticked' : ''}`} data-testid="v3-share-shape" data-shape={shape.id}
      style={{ width: Math.max(width, CARD_MIN_W) }}>
      <div className="v3-share-card-head">
        {grip}
        <label className="v3-check v3-share-tick">
          <input type="checkbox" checked={ticked} onChange={(event) => props.onTick(shape.id, event.currentTarget.checked)} aria-label={say('shapeSave', { name })} />
          <PlatformLogo shape={shape} />
          <span className="v3-share-card-name">{name}</span>
        </label>
        {props.share.shapes.length > 1 && (
          <button type="button" className="v3-icon-button v3-share-edit-target"
            aria-label={say('shapeEditTarget', { name })} title={say('shapeEditTarget', { name })}
            aria-pressed={editingTarget} onClick={() => props.onToggleEditingTarget(shape.id)} data-testid="v3-share-edit-target">
            <Icon name="edit" />
          </button>
        )}
        {shape.id !== 'frame' && (
          <button type="button" className="v3-icon-button v3-share-remove" aria-label={say('shapeRemove', { name })} title={say('shapeRemove', { name })}
            onClick={() => props.onRemove(shape.id)}>✕</button>
        )}
      </div>
      <div
        ref={photoEl}
        className={`v3-share-photo${gesture?.kind === 'text' || gesture?.kind === 'mark' ? ' is-placing' : ''}`}
        style={{ width, height, touchAction: 'none' }}
        role="group"
        tabIndex={0}
        aria-label={`${name}: ${fitWords(layout)}. ${T.shapeTip}`}
        title={version === 'overlay' ? T.overlayKeysTip : T.shapeZoomHint}
        aria-keyshortcuts={version === 'overlay' ? 'T W Enter Escape Control+C Control+V' : 'Control+C Control+V'}
        data-part={part ?? ''}
        data-testid="v3-share-photo"
        data-zoom={String(Math.round(zoomOf * 100))}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={(event) => { pointers.current.delete(event.pointerId); setGesture(null); }}
        onDoubleClick={(event) => {
          // A double-click in the typing box or on the text or mark is not a reset.
          if ((event.target as HTMLElement).closest('textarea') || editing) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const p = parts.current;
          if (version === 'overlay' && p && (inside(p.text, event.clientX - rect.left, event.clientY - rect.top) || inside(p.mark, event.clientX - rect.left, event.clientY - rect.top))) return;
          // A wheel zoom still settling is dropped: double-click always ends at the automatic framing.
          if (wheelCommit.current) { clearTimeout(wheelCommit.current); wheelCommit.current = null; }
          wheelState.current = null;
          setWheelZoom(null);
          props.onOverride(shape.id, null);
        }}
        onFocus={() => props.onFocus(shape.id)}
        onKeyDown={keys}
      >
        <ShapePreview props={props} width={width} height={height} live={live} finish={liveFinish} onParts={onParts} />
        {(gesture?.kind === 'text' || gesture?.kind === 'mark') && <Guides guides={gesture.guides} photo={gesture.photo} />}
        {version === 'overlay' && part && !gesture && !editing && (() => {
          // The picked part: a dashed outline round it (a line pattern, not a colour), never a fill over the photo.
          const b = part === 'text' ? parts.current?.text : parts.current?.mark;
          return b ? <span className="v3-share-picked" aria-hidden="true" data-testid="v3-share-picked" style={{ left: b.x - 3, top: b.y - 3, width: b.width + 6, height: b.height + 6 }} /> : null;
        })()}
        {editing && (
          <textarea
            className="v3-share-overtype"
            data-testid="v3-share-overtype"
            aria-label={say('typeBox', { name })}
            title={T.typeOnPhotoTip}
            autoFocus
            defaultValue={editing.text}
            rows={Math.max(1, editing.text.split('\n').length)}
            style={{ left: editing.box.x, top: editing.box.y, minWidth: Math.max(160, editing.box.width + 24), minHeight: editing.box.height + 8, fontSize: editing.size }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Escape') { event.preventDefault(); finishTyping(false, ''); }
              if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); finishTyping(true, event.currentTarget.value); }
            }}
            onInput={(event) => { event.currentTarget.rows = Math.max(1, event.currentTarget.value.split('\n').length); }}
            onBlur={(event) => finishTyping(true, event.currentTarget.value)}
          />
        )}
      </div>
      <p className="v3-share-card-said v3-small" aria-live="polite" data-testid="v3-share-said">{editing ? T.typedNote : said}</p>
      <p className="v3-share-card-size">{sizeWords(layout, props.platformSize)}</p>
      <p className="v3-share-card-fit" data-testid="v3-share-fit">{fitWords(layout)}</p>
      <div className="v3-share-card-zoom">
        <button type="button" className="v3-icon-button" aria-label={say('shapeZoomOut', { name })} title={say('shapeZoomOut', { name })} disabled={zoomOf <= 1.001}
          onClick={() => zoomTo(zoomOf / 1.25, true)} data-testid="v3-share-shape-zoom-out">−</button>
        <span className="v3-share-zoom" aria-live="polite" data-testid="v3-share-shape-zoom">{say('shareZoomLevel', { value: Math.round(shownZoom * 100) })}</span>
        <button type="button" className="v3-icon-button" aria-label={say('shapeZoomIn', { name })} title={say('shapeZoomIn', { name })} disabled={zoomOf >= MAX_SHAPE_ZOOM}
          onClick={() => zoomTo(zoomOf * 1.25, true)} data-testid="v3-share-shape-zoom-in">+</button>
      </div>
      <div className="v3-share-versions" role="radiogroup" aria-label={say('versionLabel', { name })}>
        {(['clean', 'overlay'] as const).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={version === v} className="v3-share-version"
            onClick={() => props.onVersion(shape.id, v)}>{v === 'clean' ? T.versionClean : T.versionOverlay}</button>
        ))}
      </div>
    </div>
  );
}

/** Actions for the preview in focus, kept outside the pannable and zoomable surface. */
function FormatActions({ props, shape }: { props: CanvasProps; shape?: ShareShape }) {
  const name = shape ? nameOnPhoto(shape, props.share.shapes) : null;
  return (
    <div className="v3-format-actions" data-testid="v3-format-actions" role="group" aria-label={T.shareCanvasLabel}>
      <button type="button" className="v3-button v3-small" onClick={props.onAdd} data-testid="v3-share-add">
        <Icon name="add" /><span>{T.shareAddShape}</span>
      </button>
      <button type="button" className="v3-button v3-small" onClick={() => shape && props.onDuplicate(shape.id)}
        disabled={!shape || props.share.shapes.length >= MAX_SHARE_SHAPES} aria-label={name ? `${T.shareDuplicateShape} · ${name}` : T.shareDuplicateShape}
        data-testid="v3-share-duplicate">
        <Icon name="copy" /><span>{T.shareDuplicateShape}</span>
      </button>
    </div>
  );
}

const ROW_HEIGHT = 230;
/** A card's words and buttons under or over its photo (name, tick, size, fit, versions), in screen pixels. */
const CARD_CHROME = 168;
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
  // This is a workbench layout, not part of the photo's crop or save recipe.
  const [boardOffsets, setBoardOffsets] = useState<ReadonlyMap<string, ReadonlyMap<string, BoardOffset>>>(() => new Map());
  const photoKey = props.boardPhotoId ?? '';
  const offsets = boardOffsets.get(photoKey);
  const moveCard = (shapeId: string, delta: BoardOffset) => setBoardOffsets((old) => {
    const board = new Map(old.get(photoKey));
    const bound = (n: number) => Math.max(-1200, Math.min(1200, n));
    if (!delta.x && !delta.y) board.delete(shapeId);
    else board.set(shapeId, { x: bound(delta.x), y: bound(delta.y) });
    const next = new Map(old);
    if (board.size) next.set(photoKey, board); else next.delete(photoKey);
    return next;
  });
  const moved = props.layouts.some((l) => offsets?.has(l.shape.id));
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
  const place = (zoom: number, positions = offsets) => {
    const out: { x: number; y: number; w: number; h: number }[] = [];
    let y = 0;
    rows.forEach((_, r) => {
      let x = 0;
      world.forEach((s, i) => {
        if (rowOf[i] !== r) return;
        const w = Math.round(s.w * zoom), h = Math.round(s.h * zoom);
        const shift = positions?.get(props.layouts[i].shape.id) ?? ZERO_BOARD_OFFSET;
        out[i] = { x: x + shift.x * zoom, y: y + shift.y * zoom, w, h };
        x += Math.max(w, CARD_MIN_W) + CARD_GAP;
      });
      y += Math.round(rowPhotoH[r] * zoom) + CARD_CHROME + CARD_GAP;
    });
    return out;
  };
  const spots = place(view.zoom).map((s) => ({ ...s, x: s.x + view.x, y: s.y + view.y }));

  const fitAll = (positions = offsets) => {
    const widest = Math.max(1e-6, ...rows.map((_, r) => rowPhotoW[r] / Math.max(1, size.width - 48 - (rowCount[r] - 1) * CARD_GAP)));
    const tall = rowPhotoH.reduce((a, b) => a + b, 0) / Math.max(1, size.height - 48 - rows.length * (CARD_CHROME + CARD_GAP));
    const max = props.layouts.length === 1 ? 1.6 : 1;
    let zoom = clampViewZoom(Math.min(max, 1 / widest, 1 / Math.max(1e-6, tall)));
    const bounds = (z: number) => {
      const cards = place(z, positions);
      return {
        left: Math.min(0, ...cards.map((s) => s.x)),
        top: Math.min(0, ...cards.map((s) => s.y)),
        right: Math.max(1, ...cards.map((s) => s.x + Math.max(s.w, CARD_MIN_W))),
        bottom: Math.max(1, ...cards.map((s) => s.y + s.h + CARD_CHROME)),
      };
    };
    let b = bounds(zoom);
    // Chrome and card gaps are screen pixels, so refit actual extents after scaling.
    for (let i = 0; positions?.size && i < 8; i++) {
      const factor = Math.min(1, Math.max(1, size.width - 48) / (b.right - b.left), Math.max(1, size.height - 48) / (b.bottom - b.top));
      const next = clampViewZoom(zoom * factor);
      if (zoom - next < 0.002) break;
      zoom = next;
      b = bounds(zoom);
    }
    setView({ zoom, x: Math.max(24, (size.width - (b.right - b.left)) / 2) - b.left, y: 24 - b.top });
  };
  const tidy = () => {
    setBoardOffsets((old) => {
      const next = new Map(old);
      next.delete(photoKey);
      return next;
    });
    fitAll(new Map());
  };
  // A new photo or a new shape starts with everything in view, including that photo's moved cards.
  const shapeKey = props.layouts.map((l) => l.shape.id).join(' ');
  useEffect(() => { fitAll(); }, [photoKey, shapeKey, size.width, size.height]); // eslint-disable-line react-hooks/exhaustive-deps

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
            <div key={layout.shape.id} className="v3-share-spot"
              style={{ left: spots[i].x, top: spots[i].y, minWidth: CARD_MIN_W, zIndex: props.focus === layout.shape.id ? 1 : undefined }}>
              <ShapeCard props={props} layout={layout} width={spots[i].w} height={spots[i].h} grip={
                <FormatBoardGrip name={shapeName(layout.shape)} zoom={view.zoom} offset={offsets?.get(layout.shape.id) ?? ZERO_BOARD_OFFSET}
                  onFocus={() => props.onFocus(layout.shape.id)} onMove={(next) => moveCard(layout.shape.id, next)} />
              } />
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
        <button type="button" className="v3-button v3-small" onClick={() => fitAll()}><Icon name="fit" /><span>{T.shareFitAll}</span></button>
        {moved && <button type="button" className="v3-button v3-small" onClick={tidy} data-testid="v3-share-tidy-board">{T.shareTidyFormatBoard}</button>}
        <FormatActions props={props} shape={(props.layouts.find(({ shape }) => shape.id === props.focus) ?? props.layouts[0])?.shape} />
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
      <div className="v3-share-chips">
        {/* Only the tabs are in the tablist (axe: aria-required-children). */}
        <div role="tablist" aria-label={T.shareCanvasLabel} className="v3-share-tablist">
        {props.layouts.map((l) => (
          <button key={l.shape.id} type="button" role="tab" aria-selected={l.shape.id === layout.shape.id} className="v3-share-chip"
            onClick={() => props.onFocus(l.shape.id)}>
            {props.share.selected.includes(l.shape.id) ? '✓ ' : ''}{nameOnPhoto(l.shape, props.share.shapes)}
          </button>
        ))}
        </div>
        {props.extra}
      </div>
      <FormatActions props={props} shape={layout.shape} />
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
