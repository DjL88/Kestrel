/**
 * Share › Carousel: "One wide photo, split seamlessly" (the base frame cut into N touching panels; joins kept off the
 * subject where the picture allows, a ⚠ and words when not, and the joins drawn on the strip) or "Several photos in
 * order" (each framed in the panel's shape round its subject). Panel count − / +, panel shape 4:5 / 1:1 / 9:16, a swipe
 * preview (← → or swipe), and every panel saved at its own pixels: never made larger than the photo gives.
 *
 * Editable like V2's carousel (owner, 30 Nov 2026): tap a panel to choose it; drag it to reframe (a wide photo's strip
 * slides as one, so the joins stay seamless); pinch, Ctrl+scroll or − / + to zoom a photo's panel; move panels earlier
 * or later; and give each panel its own text in one shared look (font, size, colour, place, box). The preview is the
 * saved file: panel text is drawn by the same code (shareDraw.ts drawRows).
 */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { CAROUSEL_ASPECT, MAX_PANELS, MIN_PANELS, cleanPanels, movePhoto, planCarousel, stripOffset, type CarouselShape, type PixelRect } from '../../../core/carouselSplit';
import { COMMON_GRIDS, MAX_GRID, MIN_GRID, cleanRowsCols, gridOffset, planGrid, postNumber, type GridPlan } from '../../../core/gridSplit';
import type { ShareWatermark } from '../../../core/shareDoc';
import { NINE_POINTS, OVERLAY_FONT_FACES, OVERLAY_FONTS, type NinePoint, type OverlayFontId, type OverlayRowsBlock } from '../../../core/overlayRows';
import { dragOverride, planShape } from '../../../core/shareShapes';
import type { ShapeOverride } from '../../../core/v3Framing';
import type { V3Photo } from '../../contract';
import { Icon } from '../Icons';
import { photoBase, photoFacts, sourceCut, WHOLE, type PhotoBase } from '../sharePlan';
import { sharePlace } from '../placeWords';
import { T, num, say } from '../text';
import { drawMarkOnPiece, drawRows, fontsReady, loadImage, splitInk } from './shareDraw';

/** One wide photo in a row of panels, one photo cut into a grid of tiles, or several photos in order. */
export type CarouselHow = 'wide' | 'grid' | 'several';

/** The one look every panel's text shares. */
export interface CarouselCaption { font: OverlayFontId; size: number; colour: string; at: NinePoint; box: boolean }
export const DEFAULT_CAPTION: CarouselCaption = { font: 'jakarta', size: 0.05, colour: '#ffffff', at: 'bottom-left', box: false };

export interface CarouselSettings {
  how: CarouselHow; panels: number; shape: CarouselShape; keepOff: boolean; offset: number | null; order: string[];
  /** Several photos: each photo's own framing in its panel (drag, zoom). */
  framing?: Record<string, ShapeOverride>;
  /** Text per panel, by panel number (0 first). May use {fields}. */
  texts?: Record<number, string>;
  caption?: CarouselCaption;
  /** The panel being edited. */
  active?: number;
  /** Grid: rows and columns of tiles (1–4 each, at least two tiles). */
  rows?: number;
  cols?: number;
  /** Draw the Formats watermark: once across a split picture (wide, grid), or on every panel (several). */
  mark?: boolean;
}

/** The watermark a carousel draws, and its own logo picture when it is one. */
export interface CarouselMark { mark: ShareWatermark; own: HTMLImageElement | null }

export const gridOf = (settings: CarouselSettings) => cleanRowsCols(settings.rows ?? 3, settings.cols ?? 3);

export function planGridFor(settings: CarouselSettings, base: { width: number; height: number; subject: PhotoBase['subject'] }): GridPlan | null {
  const { rows, cols } = gridOf(settings);
  return planGrid({ width: base.width, height: base.height, rows, cols, tileAspect: CAROUSEL_ASPECT[settings.shape], subject: base.subject, offset: settings.offset });
}

/** A watermark worth drawing (null when Formats has none, or its text is empty). */
export function usableMark(mark: ShareWatermark | null | undefined, own: HTMLImageElement | null): CarouselMark | null {
  if (!mark || mark.kind === 'none') return null;
  if (mark.kind === 'image' && !own) return null;
  if (mark.kind === 'signature' && !mark.text.trim()) return null;
  return { mark, own };
}
const baseCache = new WeakMap<V3Photo, PhotoBase>();
const baseOf = (photo: V3Photo): PhotoBase => { let base = baseCache.get(photo); if (!base) { base = photoBase(photo); baseCache.set(photo, base); } return base; };
export const DEFAULT_CAROUSEL: CarouselSettings = { how: 'wide', panels: 3, shape: '45', keepOff: true, offset: null, order: [] };

/** A panel: which photo, its rectangle in whole pixels of that photo's base frame, and its text. */
export interface CarouselPanel {
  photo: V3Photo; cut: (base: PhotoBase) => PixelRect | null; text: string; caption: CarouselCaption;
  /** The whole picture this panel is a piece of (the strip or the grid; the panel itself for several photos). */
  whole: (base: PhotoBase) => PixelRect | null;
  /** The watermark to draw, when "Add my watermark" is on. */
  mark: CarouselMark | null;
  /** The saved file's name part: "carousel-2", or "grid-post-1" (the posting order). */
  fileTag: string;
}

/** A panel's text as an overlay block, drawn by the same code as the Formats overlay (preview = export). */
export function captionBlock(text: string, caption: CarouselCaption): OverlayRowsBlock {
  return {
    on: true, at: caption.at,
    rows: [{ id: 'panel', text, style: 'normal', shown: true, font: caption.font, size: caption.size, weight: 700, colour: caption.colour }],
    box: { on: caption.box, colour: '#000000', opacity: 0.5, padding: 0.5, radius: 0.3 },
  };
}

function useImage(photo: V3Photo | null) {
  const url = photo ? photo.edit.afterUrl ?? photo.thumbUrl : null;
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    let live = true;
    setImage(null);
    if (url) void loadImage(url).then((img) => { if (live) setImage(img); }, () => undefined);
    return () => { live = false; };
  }, [url]);
  return image;
}

function wideCut(settings: CarouselSettings, index: number) {
  return (base: PhotoBase) => planCarousel({ width: base.width, height: base.height, panels: settings.panels, panelAspect: CAROUSEL_ASPECT[settings.shape], subject: base.subject, keepOffJoins: settings.keepOff, offset: settings.offset })?.cuts[index] ?? null;
}

function shapeCut(settings: CarouselSettings, photoId: string) {
  return (base: PhotoBase) => {
    const plan = planShape({ id: 'panel', preset: 'custom', aspect: CAROUSEL_ASPECT[settings.shape] }, base.width, base.height, base.subject, settings.framing?.[photoId] ?? null);
    return plan ? { x: plan.rect.x, y: plan.rect.y, width: plan.rect.width, height: plan.rect.height } : null;
  };
}

function wideWhole(settings: CarouselSettings) {
  return (base: PhotoBase) => planCarousel({ width: base.width, height: base.height, panels: settings.panels, panelAspect: CAROUSEL_ASPECT[settings.shape], subject: base.subject, keepOffJoins: settings.keepOff, offset: settings.offset })?.strip ?? null;
}

/** How many panels or tiles these settings make (several: the photos chosen). */
export function panelCount(settings: CarouselSettings, picks: readonly V3Photo[]): number {
  if (settings.how === 'wide') return cleanPanels(settings.panels);
  if (settings.how === 'grid') { const { rows, cols } = gridOf(settings); return rows * cols; }
  return settingsOrder(settings, picks).length;
}

/** The panels a carousel saves, in order (a grid's tiles in reading order, each named with its posting number). */
export function carouselPanels(settings: CarouselSettings, current: V3Photo | null, picks: readonly V3Photo[], mark: CarouselMark | null = null): CarouselPanel[] {
  const caption = settings.caption ?? DEFAULT_CAPTION;
  const text = (i: number) => settings.texts?.[i] ?? '';
  const drawn = settings.mark ? mark : null;
  if (settings.how === 'wide') {
    if (!current) return [];
    return Array.from({ length: cleanPanels(settings.panels) }, (_, i) => ({ photo: current, cut: wideCut(settings, i), whole: wideWhole(settings), text: text(i), caption, mark: drawn, fileTag: `carousel-${i + 1}` }));
  }
  if (settings.how === 'grid') {
    if (!current) return [];
    const count = panelCount(settings, picks);
    return Array.from({ length: count }, (_, i) => ({
      photo: current, cut: (base: PhotoBase) => planGridFor(settings, base)?.tiles[i] ?? null, whole: (base: PhotoBase) => planGridFor(settings, base)?.area ?? null,
      text: text(i), caption, mark: drawn, fileTag: `grid-post-${postNumber(i, count)}`,
    }));
  }
  const byId = new Map(picks.map((p) => [p.id, p]));
  return settingsOrder(settings, picks).map((id) => byId.get(id)).filter((p): p is V3Photo => !!p).map((photo, i) => {
    const cut = shapeCut(settings, photo.id);
    return { photo, cut, whole: cut, text: text(i), caption, mark: drawn, fileTag: `carousel-${i + 1}` };
  });
}

/** Move panel `from` to `to`: its photo (several) and its text go together. */
export function movePanel(settings: CarouselSettings, picks: readonly V3Photo[], from: number, to: number): CarouselSettings {
  const count = panelCount(settings, picks);
  if (from < 0 || from >= count || to < 0 || to >= count || from === to) return settings;
  const texts = Array.from({ length: count }, (_, i) => settings.texts?.[i] ?? '');
  const [moved] = texts.splice(from, 1);
  texts.splice(to, 0, moved);
  const next: CarouselSettings = { ...settings, texts: Object.fromEntries(texts.map((t, i) => [i, t]).filter(([, t]) => t)), active: to };
  if (settings.how === 'several') next.order = movePhoto(settingsOrder(settings, picks), from, to);
  return next;
}

const settingsOrder = (settings: CarouselSettings, picks: readonly V3Photo[]) =>
  (settings.order.length ? settings.order : picks.slice(0, settings.panels).map((p) => p.id)).filter((id) => picks.some((p) => p.id === id));

function PanelCanvas({ photo, base, cut, width, label, text = '', caption = DEFAULT_CAPTION, whole = null, mark = null }: {
  photo: V3Photo; base: PhotoBase; cut: PixelRect | null; width: number; label: string; text?: string; caption?: CarouselCaption;
  whole?: PixelRect | null; mark?: CarouselMark | null;
}) {
  const image = useImage(photo);
  const ref = useRef<HTMLCanvasElement>(null);
  const height = cut ? Math.round(width * (cut.height / cut.width)) : width;
  const [fonts, setFonts] = useState(0);
  useEffect(() => { let on = true; void fontsReady([{ overlay: captionBlock('x', caption), watermark: { kind: 'none', text: '', size: 0.06, opacity: 1, at: 'centre' }, border: { kind: 'none', width: 0 } }]).then(() => { if (on) setFonts((n) => n + 1); }); return () => { on = false; }; }, [caption.font]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = cut ? `${cut.x},${cut.y},${cut.width},${cut.height}` : '';
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !image || !cut) return;
    canvas.width = Math.round(width * 1.5); canvas.height = Math.round(height * 1.5);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const frac = { x0: cut.x / base.width, y0: cut.y / base.height, x1: (cut.x + cut.width) / base.width, y1: (cut.y + cut.height) / base.height };
    const s = sourceCut(image.naturalWidth, image.naturalHeight, WHOLE, base.rect, frac);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, s.x, s.y, s.width, s.height, 0, 0, canvas.width, canvas.height);
    if (text.trim()) drawRows(ctx, captionBlock(text, caption), photoFacts(photo, sharePlace(photo)), { x: 0, y: 0, width: canvas.width, height: canvas.height }, Math.min(canvas.width, canvas.height), null);
    // The watermark, as the saved file draws it (shareSave.ts startCarouselSave): placed on the whole picture.
    if (mark && whole) {
      const ink = splitInk(mark.mark, mark.own, whole, image, (r) => sourceCut(image.naturalWidth, image.naturalHeight, WHOLE, base.rect,
        { x0: r.x / base.width, y0: r.y / base.height, x1: (r.x + r.width) / base.width, y1: (r.y + r.height) / base.height }));
      drawMarkOnPiece(ctx, mark.mark, mark.own, whole, cut, canvas.width / cut.width, ink);
    }
  }, [image, key, base, width, height, text, caption, fonts, photo, mark, whole?.x, whole?.y, whole?.width, whole?.height]); // eslint-disable-line react-hooks/exhaustive-deps
  return image ? <canvas ref={ref} style={{ width, height }} className="v3-share-panel-img" role="img" aria-label={label} />
    : <div className="v3-share-waiting" style={{ width, height }}>{T.sharePreviewWaiting}</div>;
}

export function CarouselView({ settings, onSettings, current, picks, phone, mark = null }: {
  settings: CarouselSettings; onSettings: (s: CarouselSettings) => void; current: V3Photo | null; picks: readonly V3Photo[]; phone: boolean;
  /** The Formats watermark (drawn when "Add my watermark" is on). */
  mark?: CarouselMark | null;
}) {
  const [at, setAt] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const [canvasWidth, setCanvasWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
    const read = () => {
      const style = getComputedStyle(node);
      setCanvasWidth(Math.max(1, node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
    };
    read();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, []);
  const panels = carouselPanels(settings, current, picks, mark);
  const count = panels.length;
  const active = Math.min(Math.max(0, settings.active ?? 0), Math.max(0, count - 1));
  useEffect(() => setAt(active), [active]);
  useEffect(() => { if (at >= count) setAt(Math.max(0, count - 1)); }, [at, count]);
  // One base per photo object (a WeakMap): the same photo gives the same base, so the panel canvases redraw only when
  // a photo really changes, not on every snapshot tick.
  const bases = new Map(panels.map((p) => [p.photo.id, baseOf(p.photo)]));
  const wideBase = settings.how === 'wide' && current ? bases.get(current.id) ?? baseOf(current) : null;
  const wide = wideBase ? planCarousel({ width: wideBase.width, height: wideBase.height, panels: settings.panels, panelAspect: CAROUSEL_ASPECT[settings.shape], subject: wideBase.subject, keepOffJoins: settings.keepOff, offset: settings.offset }) : null;
  const gridBase = settings.how === 'grid' && current ? baseOf(current) : null;
  const grid = gridBase ? planGridFor(settings, gridBase) : null;
  const swipe = useRef<number | null>(null);
  const stripWidth = Math.min(canvasWidth ?? Infinity, phone ? 340 : 720);
  // Size only the displayed canvases. Keep the original pixel cuts and the pointer-to-image scale in step.
  const columns = grid ? grid.cols : Math.max(1, count);
  const firstCut = panels[0] ? panels[0].cut(bases.get(panels[0].photo.id)!) : null;
  const aspect = firstCut ? firstCut.width / firstCut.height : 1;
  const maxPanelHeight = (phone ? 340 : 420) / (grid?.rows ?? 1);
  const panelWidth = Math.max(1, Math.floor(Math.min((stripWidth - (columns - 1) * 2) / columns, maxPanelHeight * aspect)));
  const preview = panels[at];
  const previewCut = preview ? preview.cut(bases.get(preview.photo.id)!) : null;
  const previewAspect = previewCut ? previewCut.width / previewCut.height : 1;
  const previewWidth = Math.max(1, Math.floor(Math.min((canvasWidth ?? 340) - 116, phone ? 240 : 300, (phone ? 280 : 340) * previewAspect)));
  // A drag on the strip: a wide photo's strip slides as one; a photo's panel is reframed on its own. Live while
  // dragging, settled when let go.
  const drag = useRef<{ x: number; y: number; panel: number; startOffset: number; start: ShapeOverride | null; moved: boolean } | null>(null);
  const [live, setLive] = useState<CarouselSettings | null>(null);
  const shown = live ?? settings;
  const shownPanels = live ? carouselPanels(live, current, picks) : panels;

  const startFor = (i: number): ShapeOverride | null => {
    const panel = panels[i];
    if (!panel || settings.how !== 'several') return null;
    const base = bases.get(panel.photo.id)!;
    const plan = planShape({ id: 'panel', preset: 'custom', aspect: CAROUSEL_ASPECT[settings.shape] }, base.width, base.height, base.subject, settings.framing?.[panel.photo.id] ?? null);
    return plan ? dragOverride(plan, 0, 0, settings.framing?.[panel.photo.id]?.zoom ?? 1) : null;
  };
  const down = (i: number) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const startOffset = settings.offset ?? (wide && wideBase ? stripOffset(wide, wideBase.width) : grid && gridBase ? gridOffset(grid, gridBase.width, gridBase.height) : 0);
    drag.current = { x: event.clientX, y: event.clientY, panel: i, startOffset, start: startFor(i), moved: false };
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = event.clientX - d.x, dy = event.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    if (settings.how === 'wide' && wide && wideBase) {
      const free = wideBase.width - wide.strip.width;
      if (free <= 0) return;
      const dxBase = dx * (wide.strip.width / Math.max(1, panelWidth * count));
      setLive({ ...settings, offset: Math.max(-1, Math.min(1, d.startOffset - (2 * dxBase) / free)) });
      return;
    }
    if (settings.how === 'grid') {
      // The whole grid slides as one along the direction the photo has room in, so the tiles stay seamless.
      if (!grid || !gridBase || grid.free === 'none') return;
      const free = grid.free === 'x' ? gridBase.width - grid.area.width : gridBase.height - grid.area.height;
      const moved = (grid.free === 'x' ? dx : dy) * (grid.tileSize.width / Math.max(1, panelWidth));
      setLive({ ...settings, offset: Math.max(-1, Math.min(1, d.startOffset - (2 * moved) / free)) });
      return;
    }
    const panel = panels[d.panel];
    if (!panel || !d.start) return;
    const base = bases.get(panel.photo.id)!;
    const cut = panel.cut(base);
    if (!cut) return;
    const fw = cut.width / base.width, fh = cut.height / base.height;
    const height = panelWidth * (cut.height / cut.width);
    const plan = { frac: { x0: d.start.cx - fw / 2, y0: d.start.cy - fh / 2, x1: d.start.cx + fw / 2, y1: d.start.cy + fh / 2 } };
    const next = dragOverride(plan, (-dx / Math.max(1, panelWidth)) * fw, (-dy / Math.max(1, height)) * fh, d.start.zoom ?? 1);
    setLive({ ...settings, framing: { ...settings.framing, [panel.photo.id]: next } });
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    setAt(d.panel);
    if (d.moved && live) onSettings({ ...live, active: d.panel });
    else onSettings({ ...settings, active: d.panel });
    setLive(null);
  };

  // A grid tile says its posting number too (the profile shows the newest post first).
  const labelOf = (i: number) => (settings.how === 'grid' ? say('gridTileOf', { index: i + 1, total: count, post: postNumber(i, count) }) : say('carouselPanelOf', { index: i + 1, total: count }));
  const slider = (value: number) => (
    <label className="v3-share-slider">
      <span>{settings.how === 'grid' ? T.gridSlide : T.carouselSlide}</span>
      <input type="range" min={-1} max={1} step={0.01} value={settings.offset ?? value} data-testid="v3-share-strip-slide"
        onChange={(event) => onSettings({ ...settings, offset: Number(event.currentTarget.value) })} />
    </label>
  );

  return (
    <div ref={stage} className="v3-share-carousel" data-testid="v3-share-carousel">
      <p className="v3-muted v3-small">{settings.how === 'several' ? T.carouselEditHint : T.carouselDragStrip}</p>
      <div className={`v3-share-strip${grid ? ' is-grid' : ''}`} aria-label={settings.how === 'grid' ? T.carouselGrid : T.shareModeCarousel} role="group" data-testid={grid ? 'v3-share-grid' : undefined}
        style={{ position: 'relative', ...(grid ? { display: 'grid', gridTemplateColumns: `repeat(${columns}, ${panelWidth}px)`, gap: 2 } : {}) }}>
        {shownPanels.map((panel, i) => {
          const base = bases.get(panel.photo.id)!;
          return (
            <div key={`${panel.photo.id}-${i}`} className={`v3-share-strip-panel${i === active ? ' is-chosen' : ''}`} data-testid="v3-share-strip-panel"
              onPointerDown={down(i)} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setLive(null); }}>
              <PanelCanvas photo={panel.photo} base={base} cut={panel.cut(base)} width={panelWidth} label={labelOf(i)} text={panel.text} caption={panel.caption} whole={panel.whole(base)} mark={panel.mark} />
              <span className="v3-share-panel-number" aria-hidden="true">{settings.how === 'grid' ? postNumber(i, count) : i + 1}</span>
            </div>
          );
        })}
        {wide && shown.how === 'wide' && wide.joins.map((j, i) => (
          <span key={i} aria-hidden="true" className={`v3-share-seam${j.onSubject ? ' is-warn' : ''}`} style={{ left: (i + 1) * panelWidth }} />
        ))}
      </div>
      {wide && (
        <ul className="v3-plain-list v3-share-joins" data-testid="v3-share-joins">
          {wide.joins.some((j) => j.onSubject)
            ? wide.joins.map((j, i) => (j.onSubject ? <li key={i}>{say('carouselJoinWarn', { n: i + 1 })}</li> : null))
            : <li><Icon name="tick" size={14} /> {T.carouselJoinsOk}</li>}
        </ul>
      )}
      {grid && <p className="v3-small" data-testid="v3-share-grid-order">{T.gridPostOrder}</p>}
      {/* What the save makes, before saving: every file at its own full-size pixels (never enlarged). */}
      {firstCut && count > 0 && <p className="v3-muted v3-small" data-testid="v3-share-will-save">{say('willSaveJpegs', { count, width: num(firstCut.width), height: num(firstCut.height) })}</p>}
      {count > 0 && (
        <details className="v3-share-swipe" onToggle={(event) => {
          const open = event.currentTarget.open;
          if (open) setAt(active);
          setPreviewOpen(open);
        }}>
          <summary className="v3-small-heading">{T.carouselPreview}</summary>
          {previewOpen && preview && <>
            <div className="v3-share-swipe-stage" tabIndex={0} role="group" aria-label={labelOf(at)}
              onKeyDown={(event) => { if (event.key === 'ArrowLeft') { event.preventDefault(); setAt((a) => Math.max(0, a - 1)); } if (event.key === 'ArrowRight') { event.preventDefault(); setAt((a) => Math.min(count - 1, a + 1)); } }}
              onPointerDown={(event) => { swipe.current = event.clientX; }}
              onPointerUp={(event) => { const from = swipe.current; swipe.current = null; if (from === null) return; const dx = event.clientX - from; if (Math.abs(dx) > 50) setAt((a) => Math.max(0, Math.min(count - 1, a + (dx < 0 ? 1 : -1)))); }}>
              <button type="button" className="v3-icon-button" aria-label={T.carouselPrevPanel} disabled={at === 0} onClick={() => setAt(at - 1)}><Icon name="left" /></button>
              <PanelCanvas photo={preview.photo} base={bases.get(preview.photo.id)!} cut={previewCut} width={previewWidth} label={labelOf(at)} text={preview.text} caption={preview.caption}
                whole={preview.whole(bases.get(preview.photo.id)!)} mark={preview.mark} />
              <button type="button" className="v3-icon-button" aria-label={T.carouselNextPanel} disabled={at >= count - 1} onClick={() => setAt(at + 1)}><Icon name="right" /></button>
            </div>
            <p className="v3-muted v3-small" aria-live="polite">{labelOf(at)}</p>
          </>}
        </details>
      )}
      {settings.how === 'several' && count < 2 && <p role="status">{T.carouselNeedTwo}</p>}
      {wide && current && settings.how === 'wide' && wideBase && wide.strip.width < wideBase.width && slider(stripOffset(wide, wideBase.width))}
      {grid && gridBase && grid.free !== 'none' && slider(gridOffset(grid, gridBase.width, gridBase.height))}
    </div>
  );
}

/** The chosen panel's own controls: its text, its place in the order, its zoom and framing (several photos). */
function PanelEditor({ settings, onSettings, picks }: { settings: CarouselSettings; onSettings: (s: CarouselSettings) => void; picks: readonly V3Photo[] }) {
  const [draft, setDraft] = useState<string | null>(null);
  const count = panelCount(settings, picks);
  if (count === 0) return null;
  const i = Math.min(Math.max(0, settings.active ?? 0), count - 1);
  const n = i + 1;
  const photoId = settings.how === 'several' ? settingsOrder(settings, picks)[i] : null;
  const framing = photoId ? settings.framing?.[photoId] : undefined;
  const zoom = framing?.zoom ?? 1;
  const text = settings.texts?.[i] ?? '';
  const commit = () => { if (draft !== null && draft !== text) onSettings({ ...settings, texts: { ...settings.texts, [i]: draft } }); setDraft(null); };
  const setZoom = (z: number) => {
    if (!photoId) return;
    const photo = picks.find((p) => p.id === photoId);
    if (!photo) return;
    const base = baseOf(photo);
    const plan = planShape({ id: 'panel', preset: 'custom', aspect: CAROUSEL_ASPECT[settings.shape] }, base.width, base.height, base.subject, framing ?? null);
    if (!plan) return;
    const next = Math.min(8, Math.max(1, z));
    const rest = { ...settings.framing };
    if (next <= 1.001 && !framing) return;
    rest[photoId] = dragOverride(plan, 0, 0, next);
    onSettings({ ...settings, framing: rest });
  };
  return (
    <section className="v3-share-panel-edit" aria-label={say('carouselPanelEdit', { n })} data-testid="v3-share-panel-edit">
      <div className="v3-row">
        <button type="button" className="v3-icon-button" aria-label={T.carouselPrevPanel} title={T.carouselPrevPanel} disabled={i === 0} onClick={() => onSettings({ ...settings, active: i - 1 })}><Icon name="left" /></button>
        <strong aria-live="polite">{say('carouselPanelEdit', { n })}</strong>
        <button type="button" className="v3-icon-button" aria-label={T.carouselNextPanel} title={T.carouselNextPanel} disabled={i >= count - 1} onClick={() => onSettings({ ...settings, active: i + 1 })}><Icon name="right" /></button>
      </div>
      <label className="v3-share-field">
        <span>{say('carouselPanelText', { n })}</span>
        <input className="v3-share-input" value={draft ?? text} aria-label={say('carouselPanelText', { n })} data-testid="v3-share-panel-text"
          onChange={(event) => setDraft(event.currentTarget.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') commit(); }} />
      </label>
      <div className="v3-row">
        <button type="button" className="v3-button v3-small" disabled={i === 0} onClick={() => onSettings(movePanel(settings, picks, i, i - 1))} data-testid="v3-share-panel-earlier">← {say('carouselPanelEarlier', { n })}</button>
        <button type="button" className="v3-button v3-small" disabled={i >= count - 1} onClick={() => onSettings(movePanel(settings, picks, i, i + 1))} data-testid="v3-share-panel-later">{say('carouselPanelLater', { n })} →</button>
      </div>
      {photoId && (
        <div className="v3-row">
          <button type="button" className="v3-icon-button" aria-label={T.shareZoomOut} title={T.shareZoomOut} disabled={zoom <= 1.001} onClick={() => setZoom(zoom / 1.25)}>−</button>
          <span className="v3-share-zoom" data-testid="v3-share-panel-zoom">{say('shareZoomLevel', { value: Math.round(zoom * 100) })}</span>
          <button type="button" className="v3-icon-button" aria-label={T.shareZoomIn} title={T.shareZoomIn} disabled={zoom >= 8} onClick={() => setZoom(zoom * 1.25)}>+</button>
          <button type="button" className="v3-button v3-small" disabled={!framing} onClick={() => { const rest = { ...settings.framing }; delete rest[photoId]; onSettings({ ...settings, framing: rest }); }}>{say('carouselPanelReset', { n })}</button>
        </div>
      )}
    </section>
  );
}

/** The look every panel's text shares. */
function CaptionLook({ settings, onSettings }: { settings: CarouselSettings; onSettings: (s: CarouselSettings) => void }) {
  const caption = settings.caption ?? DEFAULT_CAPTION;
  const set = (patch: Partial<CarouselCaption>) => onSettings({ ...settings, caption: { ...caption, ...patch } });
  return (
    <details className="v3-share-caption-look">
      <summary>{T.carouselTextStyle}</summary>
      <label className="v3-share-field">
        <span>{T.fontLabel}</span>
        <select className="v3-share-select" value={caption.font} aria-label={T.fontLabel} style={{ fontFamily: OVERLAY_FONT_FACES[caption.font].css }} onChange={(event) => set({ font: event.currentTarget.value as OverlayFontId })}>
          {OVERLAY_FONTS.map((f) => <option key={f} value={f} style={{ fontFamily: OVERLAY_FONT_FACES[f].css }}>{OVERLAY_FONT_FACES[f].label}</option>)}
        </select>
      </label>
      <label className="v3-share-slider">
        <span>{T.rowSize}</span>
        <input type="range" min={2} max={12} step={0.5} value={caption.size * 100} aria-valuetext={say('percent', { value: caption.size * 100 })} onChange={(event) => set({ size: Number(event.currentTarget.value) / 100 })} />
        <output>{say('percent', { value: Math.round(caption.size * 1000) / 10 })}</output>
      </label>
      <label className="v3-share-colour">
        <span>{T.textColour}</span>
        <input type="color" value={caption.colour} aria-label={T.textColour} onChange={(event) => set({ colour: event.currentTarget.value })} />
        <code aria-hidden="true">{caption.colour.toUpperCase()}</code>
      </label>
      <label className="v3-check">
        <input type="checkbox" checked={caption.box} onChange={(event) => set({ box: event.currentTarget.checked })} />
        <span>{T.boxOn}</span>
      </label>
      <label className="v3-share-field">
        <span>{T.placeOn}</span>
        <select className="v3-share-select" value={caption.at} aria-label={T.placeOn} onChange={(event) => set({ at: event.currentTarget.value as NinePoint })}>
          {NINE_POINTS.map((p) => <option key={p} value={p}>{T[AT_WORDS[p]]}</option>)}
        </select>
      </label>
    </details>
  );
}

const AT_WORDS = {
  'top-left': 'atTopLeft', top: 'atTop', 'top-right': 'atTopRight', left: 'atLeft', centre: 'atCentre', right: 'atRight',
  'bottom-left': 'atBottomLeft', bottom: 'atBottom', 'bottom-right': 'atBottomRight',
} as const;

/** The Carousel's panel in the dock: how, panel count and shape, joins, and the photos in order. */
export function CarouselPanelControls({ settings, onSettings, picks, footer, mark = null }: {
  settings: CarouselSettings; onSettings: (s: CarouselSettings) => void; picks: readonly V3Photo[]; footer: ReactNode;
  /** The Formats watermark; without one, "Add my watermark" says where to choose it. */
  mark?: CarouselMark | null;
}) {
  const order = settingsOrder(settings, picks);
  const set = (patch: Partial<CarouselSettings>) => onSettings({ ...settings, ...patch });
  const { rows, cols } = gridOf(settings);
  const setGrid = (r: number, c: number) => { const next = cleanRowsCols(r, c); set({ rows: next.rows, cols: next.cols, offset: null, active: 0 }); };
  const howWords = { wide: T.carouselOneWide, grid: T.carouselGrid, several: T.carouselSeveral } as const;
  return (
    <div className="v3-share-carousel-panel">
      <div className="v3-share-seg v3-share-seg-stack" role="radiogroup" aria-label={T.carouselHow}>
        {(['wide', 'grid', 'several'] as const).map((how) => (
          <button key={how} type="button" role="radio" aria-checked={settings.how === how} title={how === 'grid' ? T.carouselGridTip : howWords[how]}
            onClick={() => set({ how, offset: null, active: 0 })} data-testid={`v3-share-how-${how}`}>
            {howWords[how]}
          </button>
        ))}
      </div>
      {settings.how === 'grid' && (
        <>
          <div className="v3-share-seg" role="radiogroup" aria-label={T.carouselGrid}>
            {COMMON_GRIDS.map((g) => (
              <button key={`${g.rows}x${g.cols}`} type="button" role="radio" aria-checked={rows === g.rows && cols === g.cols} title={say('gridSizeTip', { rows: g.rows, cols: g.cols })}
                onClick={() => setGrid(g.rows, g.cols)} data-testid={`v3-share-grid-${g.rows}x${g.cols}`}>
                {say('gridSize', { rows: g.rows, cols: g.cols })}
              </button>
            ))}
          </div>
          <div className="v3-row v3-share-count">
            <span>{T.gridRows}</span>
            <button type="button" className="v3-button v3-small" aria-label={T.gridFewerRows} title={T.gridFewerRows} disabled={rows <= MIN_GRID || (rows - 1) * cols < 2} onClick={() => setGrid(rows - 1, cols)}>−</button>
            <span aria-live="polite" data-testid="v3-share-grid-rows">{rows}</span>
            <button type="button" className="v3-button v3-small" aria-label={T.gridMoreRows} title={T.gridMoreRows} disabled={rows >= MAX_GRID} onClick={() => setGrid(rows + 1, cols)}>+</button>
          </div>
          <div className="v3-row v3-share-count">
            <span>{T.gridCols}</span>
            <button type="button" className="v3-button v3-small" aria-label={T.gridFewerCols} title={T.gridFewerCols} disabled={cols <= MIN_GRID || rows * (cols - 1) < 2} onClick={() => setGrid(rows, cols - 1)}>−</button>
            <span aria-live="polite" data-testid="v3-share-grid-cols">{cols}</span>
            <button type="button" className="v3-button v3-small" aria-label={T.gridMoreCols} title={T.gridMoreCols} disabled={cols >= MAX_GRID} onClick={() => setGrid(rows, cols + 1)}>+</button>
          </div>
        </>
      )}
      {settings.how === 'wide' && (
        <div className="v3-row v3-share-count">
          <button type="button" className="v3-button v3-small" aria-label={T.carouselFewer} disabled={settings.panels <= MIN_PANELS} onClick={() => set({ panels: cleanPanels(settings.panels - 1), offset: null })}>−</button>
          <span aria-live="polite" data-testid="v3-share-panel-count">{say('carouselPanels', { count: settings.panels })}</span>
          <button type="button" className="v3-button v3-small" aria-label={T.carouselMore} disabled={settings.panels >= MAX_PANELS} onClick={() => set({ panels: cleanPanels(settings.panels + 1), offset: null })}>+</button>
        </div>
      )}
      <h3 className="v3-small-heading">{T.carouselShape}</h3>
      <div className="v3-share-seg" role="radiogroup" aria-label={T.carouselShape}>
        {(['45', '11', '916'] as const).map((shape) => (
          <button key={shape} type="button" role="radio" aria-checked={settings.shape === shape} onClick={() => set({ shape, offset: null })}>
            {shape === '45' ? '4:5' : shape === '11' ? '1:1' : '9:16'}
          </button>
        ))}
      </div>
      {settings.how === 'wide' && (
        <label className="v3-check">
          <input type="checkbox" checked={settings.keepOff} onChange={(event) => set({ keepOff: event.currentTarget.checked, offset: null })} />
          <span>{T.carouselKeepOff}</span>
        </label>
      )}
      <label className="v3-check" title={mark ? (settings.how === 'several' ? T.carouselMarkSeveralTip : T.carouselMarkTip) : T.shareMarkNone}>
        <input type="checkbox" checked={!!settings.mark && !!mark} disabled={!mark} onChange={(event) => set({ mark: event.currentTarget.checked })} data-testid="v3-share-carousel-mark" />
        <span>{T.shareMarkOn}</span>
      </label>
      {!mark && <p className="v3-muted v3-small">{T.shareMarkNone}</p>}
      <PanelEditor key={settings.active ?? 0} settings={settings} onSettings={onSettings} picks={picks} />
      <CaptionLook settings={settings} onSettings={onSettings} />
      {settings.how === 'several' && (
        <>
          <h3 className="v3-small-heading">{T.carouselPhotos}</h3>
          <ul className="v3-plain-list v3-share-order">
            {picks.map((photo) => {
              const at = order.indexOf(photo.id);
              return (
                <li key={photo.id}>
                  <label className="v3-check">
                    <input type="checkbox" checked={at >= 0} aria-label={say('carouselUse', { name: photo.name })}
                      onChange={(event) => set({ order: event.currentTarget.checked ? [...order, photo.id].slice(0, MAX_PANELS) : order.filter((id) => id !== photo.id) })} />
                    <span>{at >= 0 ? `${at + 1}. ` : ''}{photo.name}</span>
                  </label>
                  {at >= 0 && (
                    <span>
                      <button type="button" className="v3-icon-button" aria-label={say('carouselEarlier', { name: photo.name })} disabled={at === 0} onClick={() => set({ order: movePhoto(order, at, at - 1) })}>↑</button>
                      <button type="button" className="v3-icon-button" aria-label={say('carouselLater', { name: photo.name })} disabled={at === order.length - 1} onClick={() => set({ order: movePhoto(order, at, at + 1) })}>↓</button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {footer}
    </div>
  );
}
