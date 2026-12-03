/**
 * Share › Collage, on V2's collage engine (src/core/collage.ts: layouts, windows, framing in a window; the saved page is
 * drawn by collagePageRender.ts with the same window geometry, `collageSlotPlacement`). Layouts are offered by how many
 * photos there are; drag a pick onto a cell (or tap a cell, then a pick), drag one cell onto another to swap; drag in
 * a cell to move the photo and pinch, the wheel or − / + to zoom it. Page sizes Instagram 4:5, Square and Print A4,
 * each with its pixel sufficiency in words; gap and background; "Fill from my best" (one per part of the day).
 *
 * Owner-approved additions (wireframes "Desktop · Share › Collage", "Phone · Collage", 30 Nov 2026), on the reviewed
 * collage engine through collageEdit.ts: ✎ Custom layout (move and resize frames with snapping, add and remove, save
 * your own layout), Templates (Four seasons, Staggered four, Before and after), Background (colour, from the photos,
 * a photo blurred) and Save as Social JPEG or PDF photobook (300 ppi, 3 mm bleed), each with its pixel check.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { blurredPhotoBackground, pickBackgroundColour, type CollageBackground, type PixelSample } from '../../../core/collageBackground';
import { deleteMyLayout, readMyLayouts, saveAsMyLayout, useMyLayout, type MyLayouts, type SnapGuide } from '../../../core/collageCustom';
import { COLLAGE_TEMPLATE_IDS } from '../../../core/collageTemplates';
import {
  addFrame, applyTemplate, backgroundPatch, guideStyle, makeCustom, moveFrame, NOTE_WORDS, pageLayout, PDF_SIZES, pdfCheck, removeFrame,
  resizeFrame, setLayout, TEMPLATE_WORDS, type CollageOutputKind, type PdfSize,
} from '../collageEdit';
import {
  changeCollageFormat, changeCollageTemplate, collagePage, collageShapes, collageSlotPlacement, createCollage, modifyCollagePage,
  placeCollagePhoto, setCollageSlotFraming, type CollageDocument, type CollagePage, type CollageTemplate,
} from '../../../core/collage';
import { fillFromBest, layoutsFor, pagePixels, PAGE_FORMAT, SHARE_PAGES, sufficiency, sufficiencyWord, windowPixels, type SharePage } from '../../../core/shareCollage';
import type { V3Photo } from '../../contract';
import { photoBase } from '../sharePlan';
import { T, num, percent, say, type TextKey } from '../text';
import { drawCollageMark, fontsReady, loadImage } from './shareDraw';
import type { CarouselMark } from './CarouselView';
import './collagePreview.css';

const PAGE_WORDS: Record<SharePage, TextKey> = { ig45: 'pageIg45', square: 'pageSquare', a4: 'pageA4' };
export const pageName = (page: SharePage) => T[PAGE_WORDS[page]];

export interface CollageState {
  doc: CollageDocument;
  page: SharePage;
  /** Save as a social JPEG (the page size above) or a PDF photobook (print size below). */
  output?: CollageOutputKind;
  pdfSize?: PdfSize;
  /** The background as chosen (a blurred photo keeps its blur and dim for the save). */
  bg?: CollageBackground;
  /** ✎ Custom layout is open: frames move and resize instead of the photos inside them. */
  editing?: boolean;
  /** Words to show once (a custom layout dropped tilt, a season had no dated photo). */
  notes?: string[];
  /** The cell or frame chosen on the page (tap a cell, then a pick; Remove frame). */
  chosen?: string | null;
  /** "Add my watermark": the Formats watermark on the page (social JPEG). */
  mark?: boolean;
}

/** The page's watermark layer, drawn by the same code as the saved page (shareSave.ts saveCollage). */
function MarkLayer({ mark, width, height }: { mark: CarouselMark; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [fonts, setFonts] = useState(0);
  useEffect(() => { let on = true; void fontsReady([{ overlay: { on: false, at: 'centre', rows: [] }, watermark: mark.mark, border: { kind: 'none', width: 0 } }]).then(() => { if (on) setFonts((n) => n + 1); }); return () => { on = false; }; }, [mark]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = Math.min(2, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawCollageMark(ctx, mark, canvas.width, canvas.height);
  }, [mark, width, height, fonts]);
  return <canvas ref={ref} className="v3-collage-mark" aria-hidden="true" data-testid="v3-collage-mark" style={{ position: 'absolute', inset: 0, width, height, pointerEvents: 'none' }} />;
}

const LAYOUTS_KEY = 'inflight.v3.collage.myLayouts';
export function loadMyLayouts(): MyLayouts {
  try { return readMyLayouts(JSON.parse(localStorage.getItem(LAYOUTS_KEY) ?? 'null')); } catch { return readMyLayouts(null); }
}
function storeMyLayouts(library: MyLayouts) {
  try { localStorage.setItem(LAYOUTS_KEY, JSON.stringify(library)); } catch { /* private window: kept for this session only */ }
}

/** Page width ÷ height of the collage page shown. */
export const pageAspect = (state: CollageState) => { const size = pagePixels(state.page); return size.width / size.height; };

export function startCollage(picks: readonly V3Photo[], page: SharePage = 'ig45'): CollageState {
  const ids = bestIds(picks, 3);
  const doc = createCollage(ids, PAGE_FORMAT[page]);
  return { doc: { ...doc, pages: [doc.pages[0]], activePageId: doc.pages[0].id }, page };
}

function bestIds(picks: readonly V3Photo[], count: number): string[] {
  return fillFromBest(picks.map((p, order) => ({ id: p.id, scene: p.scene, score: p.measures?.score ?? 0, takenAt: p.exif.takenAt, order })), count);
}

/** How the page's photos fare: the lowest pixel sufficiency, and how many would be enlarged. */
export function pageSufficiency(state: CollageState, photos: ReadonlyMap<string, V3Photo>): { least: number | null; enlarged: number } {
  const page = collagePage(state.doc);
  const size = pagePixels(state.page);
  let least: number | null = null, enlarged = 0;
  for (const slot of page.slots) {
    const photo = slot.photoId ? photos.get(slot.photoId) : null;
    if (!photo) continue;
    const base = photoBase(photo);
    const times = sufficiency({ width: base.width, height: base.height }, windowPixels(slot, page.gap, size), slot.zoom ?? 1);
    least = least === null ? times : Math.min(least, times);
    if (times < 1) enlarged += 1;
  }
  return { least, enlarged };
}

export function CollageView({ state, onState, picks, phone, mark = null }: { state: CollageState; onState: (s: CollageState) => void; picks: readonly V3Photo[]; phone: boolean; mark?: CarouselMark | null }) {
  const page = collagePage(state.doc);
  const photos = new Map(picks.map((p) => [p.id, p]));
  // The chosen cell lives in the state, so the panel's Remove frame knows which one.
  const chosenCell = state.chosen ?? null;
  const setChosenCell = (next: string | null | ((c: string | null) => string | null)) => onState({ ...state, chosen: typeof next === 'function' ? next(chosenCell) : next });
  const size = pagePixels(state.page);
  // Preview magnification never enters the CollageState (which also drives JPEG, PDF and print).
  const viewport = useRef<HTMLDivElement>(null);
  const panDrag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [available, setAvailable] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [moving, setMoving] = useState(false);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return undefined;
    const measure = () => {
      const width = element.offsetWidth;
      const height = Math.max(120, Math.floor(window.innerHeight * 0.72));
      setAvailable((last) => last.width === width && last.height === height ? last : { width, height });
    };
    measure();
    const observation = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observation?.observe(element);
    window.addEventListener('resize', measure);
    return () => { observation?.disconnect(); window.removeEventListener('resize', measure); };
  }, []);
  const aspect = size.width / size.height;
  const preferred = phone ? 320 : 460;
  const fitWidth = Math.min(preferred, available.width || preferred, available.height ? available.height * aspect : preferred);
  const width = fitWidth * zoom;
  const height = width / aspect;
  const panning = zoom > 1 && moving;
  const changeZoom = (value: number) => {
    const next = Math.min(2.5, Math.max(1, value));
    setZoom(next);
    if (next === 1) {
      setMoving(false);
      viewport.current?.scrollTo(0, 0);
    }
  };
  const setDoc = (doc: CollageDocument) => onState({ ...state, doc });
  const place = (slotId: string, photoId: string) => {
    const from = page.slots.find((s) => s.photoId === photoId && s.id !== slotId);
    const target = page.slots.find((s) => s.id === slotId);
    let doc = placeCollagePhoto(state.doc, slotId, photoId);
    // A pick already on the page swaps places with what was in the cell.
    if (from) doc = placeCollagePhoto(doc, from.id, target?.photoId ?? null);
    return doc;
  };
  const swap = (a: string, b: string) => {
    const sa = page.slots.find((s) => s.id === a), sb = page.slots.find((s) => s.id === b);
    if (!sa || !sb) return;
    setDoc(placeCollagePhoto(placeCollagePhoto(state.doc, a, sb.photoId), b, sa.photoId));
  };

  const bgPhoto = page.backgroundPhotoId ? photos.get(page.backgroundPhotoId) ?? null : null;
  const bgBlur = state.bg?.kind === 'blurred-photo' ? state.bg : null;
  return (
    <div className="v3-share-collage" data-testid="v3-share-collage">
      <div className="v3-collage-preview-tools" role="group" aria-label={T.shareModeCollage} data-testid="v3-collage-preview-tools">
        <button type="button" className="v3-button" aria-pressed={zoom === 1} onClick={() => changeZoom(1)}>{T.zoomFit}</button>
        <button type="button" className="v3-button" aria-label={T.zoomOut} title={T.zoomOut} disabled={zoom === 1}
          onClick={() => changeZoom(zoom - 0.25)}><span aria-hidden="true">−</span></button>
        <output>{percent(zoom * 100)}</output>
        <button type="button" className="v3-button" aria-label={T.zoomIn} title={T.zoomIn} disabled={zoom === 2.5}
          onClick={() => changeZoom(zoom + 0.25)}><span aria-hidden="true">+</span></button>
        {zoom > 1 && <button type="button" className="v3-button" aria-pressed={panning}
          onClick={() => setMoving((value) => !value)}>{T.collageMoveView}</button>}
      </div>
      <div ref={viewport} className="v3-collage-viewport" data-panning={panning || undefined}
        style={{ maxHeight: available.height || undefined }} role="region" aria-label={pageName(state.page)}
        tabIndex={zoom > 1 ? 0 : undefined} data-testid="v3-collage-viewport"
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || zoom === 1) return;
          const moves: Record<string, [number, number]> = { ArrowLeft: [-48, 0], ArrowRight: [48, 0], ArrowUp: [0, -48], ArrowDown: [0, 48] };
          const delta = moves[event.key];
          if (delta) { event.preventDefault(); event.stopPropagation(); event.currentTarget.scrollBy(...delta); }
        }}
        onPointerDown={(event) => {
          if (!panning || event.pointerType !== 'mouse' || event.button !== 0) return;
          const element = event.currentTarget;
          element.setPointerCapture(event.pointerId);
          panDrag.current = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
        }}
        onPointerMove={(event) => {
          const point = panDrag.current;
          if (!point) return;
          event.currentTarget.scrollTo(point.left + point.x - event.clientX, point.top + point.y - event.clientY);
        }}
        onLostPointerCapture={() => { panDrag.current = null; }}>
        <div className="v3-share-page" style={{ width, height, background: page.background }} role="group" aria-label={pageName(state.page)} data-testid="v3-collage-page" inert={panning}>
          {bgPhoto && (bgPhoto.edit.afterUrl ?? bgPhoto.thumbUrl) && (
            <span className="v3-collage-bg-wrap" aria-hidden="true">
              <img className="v3-collage-bg" src={bgPhoto.edit.afterUrl ?? bgPhoto.thumbUrl ?? ''} alt="" data-testid="v3-collage-bg-photo"
                style={{ filter: `blur(${Math.max(1, Math.round(Math.max(width, height) * (bgBlur?.blur ?? 4) / 100))}px) brightness(${1 - (bgBlur?.dim ?? 0)})` }} />
            </span>
          )}
          {state.editing ? <FrameEditor state={state} onState={onState} photos={photos} width={width} height={height} onDropPick={(slotId, photoId) => setDoc(place(slotId, photoId))} /> : page.slots.map((slot, i) => (
            <Cell key={slot.id} n={i + 1} slot={slot} gap={page.gap} photo={slot.photoId ? photos.get(slot.photoId) ?? null : null} pageWidth={width} pageHeight={height}
              chosen={chosenCell === slot.id}
              onChoose={() => setChosenCell((c) => (c === slot.id ? null : slot.id))}
              onDropPick={(photoId) => setDoc(place(slot.id, photoId))}
              onDropCell={(other) => swap(other, slot.id)}
              onFrame={(framing) => setDoc(setCollageSlotFraming(state.doc, slot.id, framing))} />
          ))}
          {mark && state.mark && state.output !== 'pdf' && <MarkLayer mark={mark} width={width} height={height} />}
        </div>
      </div>
      <p className="v3-muted v3-small">{state.editing ? T.collageFrameTip : T.collageHint}</p>
      {state.notes && state.notes.length > 0 && <ul className="v3-plain-list v3-small" role="status">{state.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      <h3 className="v3-small-heading">{T.collagePicks}</h3>
      <ul className="v3-share-picks" aria-label={T.collagePicks}>
        {picks.map((photo) => (
          <li key={photo.id}>
            <button type="button" className="v3-share-pick" draggable
              onDragStart={(event) => { event.dataTransfer.setData('text/x-inflight-pick', photo.id); event.dataTransfer.effectAllowed = 'copy'; }}
              onClick={() => { if (chosenCell) onState({ ...state, doc: place(chosenCell, photo.id), chosen: null }); }}
              aria-label={photo.name} title={photo.name}>
              {photo.thumbUrl ? <img src={photo.thumbUrl} alt="" /> : <span>{photo.name}</span>}
              {page.slots.some((s) => s.photoId === photo.id) && <span className="v3-share-pick-on" aria-hidden="true">✓</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** ✎ Custom layout on the page: each frame moves (drag, arrows) and resizes (corner, + and −) with snapping. */
function FrameEditor({ state, onState, photos, width, height, onDropPick }: {
  state: CollageState; onState: (s: CollageState) => void; photos: ReadonlyMap<string, V3Photo>; width: number; height: number;
  onDropPick: (slotId: string, photoId: string) => void;
}) {
  const page = collagePage(state.doc);
  const aspect = width / height;
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const drag = useRef<{ id: string; resize: boolean; x: number; y: number; fx: number; fy: number; fw: number; fh: number } | null>(null);
  const live = useRef(state);
  live.current = state;
  const apply = (got: { doc: CollageDocument; guides: SnapGuide[] }) => { onState({ ...live.current, doc: got.doc }); setGuides(got.guides); };
  const down = (event: ReactPointerEvent<HTMLElement>, slot: CollagePage['slots'][number], resize: boolean) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: slot.id, resize, x: event.clientX, y: event.clientY, fx: slot.x, fy: slot.y, fw: slot.width, fh: slot.height };
    onState({ ...live.current, chosen: slot.id });
  };
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = ((event.clientX - d.x) / width) * 100, dy = ((event.clientY - d.y) / height) * 100;
    const doc = live.current.doc;
    apply(d.resize ? resizeFrame(doc, aspect, d.id, 'se', { x: d.fx + d.fw + dx, y: d.fy + d.fh + dy }) : moveFrame(doc, aspect, d.id, d.fx + dx, d.fy + dy));
  };
  const up = () => { drag.current = null; setGuides([]); };
  const keys = (event: ReactKeyboardEvent<HTMLElement>, slot: CollagePage['slots'][number]) => {
    const step = event.shiftKey ? 5 : 1;
    const doc = live.current.doc;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[event.key]) { event.preventDefault(); apply(moveFrame(doc, aspect, slot.id, slot.x + moves[event.key][0], slot.y + moves[event.key][1])); }
    else if (event.key === '+' || event.key === '=' || event.key === '-') {
      event.preventDefault();
      const by = event.key === '-' ? -2 : 2;
      apply(resizeFrame(doc, aspect, slot.id, 'se', { x: slot.x + slot.width + by, y: slot.y + slot.height + by }));
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onState({ ...live.current, doc: removeFrame(doc, aspect, slot.id), chosen: null });
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onState({ ...live.current, chosen: live.current.chosen === slot.id ? null : slot.id });
    }
  };
  return (
    <>
      {page.slots.map((slot, i) => {
        const photo = slot.photoId ? photos.get(slot.photoId) ?? null : null;
        const url = photo ? photo.edit.afterUrl ?? photo.thumbUrl : null;
        const label = say('collageFrame', { n: i + 1 });
        const left = (width * (slot.x + page.gap / 2)) / 100, top = (height * (slot.y + page.gap / 2)) / 100;
        const w = (width * Math.max(1, slot.width - page.gap)) / 100, h = (height * Math.max(1, slot.height - page.gap)) / 100;
        return (
          <div key={slot.id} className={`v3-collage-frame${state.chosen === slot.id ? ' is-chosen' : ''}`} role="button" tabIndex={0}
            aria-pressed={state.chosen === slot.id} aria-label={photo ? `${label}: ${photo.name}` : say('collageEmptyCell', { n: i + 1 })} title={T.collageFrameTip}
            data-testid="v3-collage-frame" style={{ left, top, width: w, height: h }}
            onPointerDown={(event) => down(event, slot, false)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
            onKeyDown={(event) => keys(event, slot)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => { event.preventDefault(); const pick = event.dataTransfer.getData('text/x-inflight-pick'); if (pick) onDropPick(slot.id, pick); }}>
            {url ? <img src={url} alt="" draggable={false} /> : null}
            <span className="v3-collage-frame-name" aria-hidden="true">{i + 1}</span>
            <span className="v3-collage-corner" role="presentation" title={say('collageResize', { n: i + 1 })}
              onPointerDown={(event) => down(event, slot, true)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
          </div>
        );
      })}
      {guides.map((g, k) => <span key={k} className="v3-collage-guide" aria-hidden="true" style={guideStyle(g)} />)}
      {guides.length > 0 && <span className="v3-sr-only" role="status">{T.collageSnapped}</span>}
    </>
  );
}

function Cell({ n, slot, gap, photo, pageWidth, pageHeight, chosen, onChoose, onDropPick, onDropCell, onFrame }: {
  n: number; slot: ReturnType<typeof collagePage>['slots'][number]; gap: number; photo: V3Photo | null; pageWidth: number; pageHeight: number; chosen: boolean;
  onChoose: () => void; onDropPick: (photoId: string) => void; onDropCell: (slotId: string) => void; onFrame: (f: { zoom?: number; panX?: number; panY?: number }) => void;
}) {
  const left = (pageWidth * (slot.x + gap / 2)) / 100, top = (pageHeight * (slot.y + gap / 2)) / 100;
  const w = (pageWidth * Math.max(1, slot.width - gap)) / 100, h = (pageHeight * Math.max(1, slot.height - gap)) / 100;
  const url = photo ? photo.edit.afterUrl ?? photo.thumbUrl : null;
  const [aspect, setAspect] = useState(1.5);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number; moved: boolean } | null>(null);
  const points = useRef(new Map<number, { x: number; y: number }>());
  const zoom = slot.zoom ?? 1;
  const box = useRef<HTMLDivElement>(null);
  const placement = collageSlotPlacement(aspect, w / h, slot);

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const wheel = (event: WheelEvent) => { if (!photo) return; event.preventDefault(); onFrame({ zoom: zoom * Math.exp(-event.deltaY * 0.002) }); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });

  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    points.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, panX: slot.panX ?? 0, panY: slot.panY ?? 0, moved: false };
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const all = points.current;
    if (all.size === 2 && all.has(event.pointerId) && photo) {
      const [a, b] = [...all.values()];
      const before = Math.hypot(a.x - b.x, a.y - b.y);
      all.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const [c, d] = [...all.values()];
      if (before > 0) onFrame({ zoom: zoom * (Math.hypot(c.x - d.x, c.y - d.y) / before) });
      if (drag.current) drag.current.moved = true;
      return;
    }
    const from = drag.current;
    if (!from || !photo) return;
    const dx = event.clientX - from.x, dy = event.clientY - from.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) from.moved = true;
    if (!from.moved) return;
    // Pan −1..1 moves from one edge of the picture to the other: one window's worth of travel per spare width.
    const spareX = Math.max(1e-6, (placement.width - 1) * w / 2), spareY = Math.max(1e-6, (placement.height - 1) * h / 2);
    onFrame({ panX: from.panX - dx / spareX, panY: from.panY - dy / spareY });
  };
  const up = (event: ReactPointerEvent<HTMLDivElement>) => {
    points.current.delete(event.pointerId);
    const from = drag.current;
    drag.current = null;
    if (from && !from.moved) onChoose();
  };

  const label = photo ? say('collageCell', { n, name: photo.name }) : say('collageEmptyCell', { n });
  return (
    <div ref={box} className={`v3-share-cell${chosen ? ' is-chosen' : ''}`} style={{ left, top, width: w, height: h, transform: slot.angle ? `rotate(${slot.angle}deg)` : undefined, clipPath: slot.clip }}
      role="button" tabIndex={0} aria-pressed={chosen} aria-label={label} data-testid="v3-share-cell" draggable={false}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; points.current.clear(); }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onChoose(); }
        else if (event.key === '+' || event.key === '=') { event.preventDefault(); onFrame({ zoom: zoom * 1.2 }); }
        else if (event.key === '-') { event.preventDefault(); onFrame({ zoom: zoom / 1.2 }); }
        else if (event.key.startsWith('Arrow')) {
          event.preventDefault();
          const step = event.shiftKey ? 0.25 : 0.05;
          onFrame({ panX: (slot.panX ?? 0) + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0), panY: (slot.panY ?? 0) + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0) });
        }
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const pick = event.dataTransfer.getData('text/x-inflight-pick');
        const cell = event.dataTransfer.getData('text/x-inflight-cell');
        if (pick) onDropPick(pick); else if (cell && cell !== slot.id) onDropCell(cell);
      }}>
      {url ? (
        <img src={url} alt="" draggable={false} onLoad={(event) => setAspect(event.currentTarget.naturalWidth / Math.max(1, event.currentTarget.naturalHeight))}
          style={{ position: 'absolute', width: `${placement.width * 100}%`, height: `${placement.height * 100}%`, left: `${placement.left * 100}%`, top: `${placement.top * 100}%` }} />
      ) : <span className="v3-share-cell-empty">{n}</span>}
      {photo && (
        <span className="v3-share-cell-swap" draggable onDragStart={(event) => { event.dataTransfer.setData('text/x-inflight-cell', slot.id); }} aria-hidden="true">⇄</span>
      )}
    </div>
  );
}

/** The Collage's panel in the dock: layouts by photo count, page size and its pixels, gap, background, fill. */
export function CollagePanelControls({ state, onState, picks, footer, mark = null }: { state: CollageState; onState: (s: CollageState) => void; picks: readonly V3Photo[]; footer: ReactNode; mark?: CarouselMark | null }) {
  const page = collagePage(state.doc);
  const filled = page.slots.filter((s) => s.photoId).length || page.slots.length;
  const layouts = layoutsFor(filled);
  const photos = new Map(picks.map((p) => [p.id, p]));
  const enough = pageSufficiency(state, photos);
  const size = pagePixels(state.page);
  const aspect = size.width / size.height;
  const output = state.output ?? 'jpeg';
  const pdfSize = state.pdfSize ?? 'a4';
  const pdf = pdfCheck(page, state.doc.format, pdfSize, (id) => { const p = photos.get(id); return p && p.edit.pixels ? photoBase(p) : null; });
  const bg = state.bg ?? { kind: 'colour' as const, colour: page.background };
  const setBg = (next: CollageBackground) => onState({ ...state, bg: next, doc: modifyCollagePage(state.doc, backgroundPatch(next)) });
  const fromPhotos = async () => {
    const ids = page.slots.map((sl) => sl.photoId).filter((id): id is string => !!id);
    const samples: PixelSample[] = [];
    for (const id of ids) {
      const url = photos.get(id)?.thumbUrl;
      if (!url) continue;
      try {
        const img = await loadImage(url);
        const canvas = document.createElement('canvas');
        canvas.width = 48; canvas.height = 48;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.drawImage(img, 0, 0, 48, 48);
        samples.push({ data: ctx.getImageData(0, 0, 48, 48).data, width: 48, height: 48 });
      } catch { /* a preview that cannot be read is left out, never guessed */ }
    }
    const colour = pickBackgroundColour(samples, 'average');
    if (colour) setBg({ kind: 'from-photos', photoIds: ids, method: 'average', colour });
  };
  return (
    <div className="v3-share-collage-panel">
      <h3 className="v3-small-heading">{T.collageLayouts} · {say('collageFor', { count: filled })}</h3>
      <div className="v3-share-layouts" role="radiogroup" aria-label={T.collageLayouts}>
        {[...new Set<CollageTemplate>([...layouts, 'triptych', 'grid', 'editorial', 'hero'])].slice(0, 6).map((id, i) => (
          <button key={id} type="button" role="radio" aria-checked={!page.customLayout && page.template === id} className="v3-share-layout"
            aria-label={say('collageLayoutName', { n: i + 1, count: collageShapes(id).length })} title={say('collageLayoutName', { n: i + 1, count: collageShapes(id).length })}
            onClick={() => onState({ ...state, editing: false, notes: [], doc: changeCollageTemplate(state.doc, id) })}>
            <svg viewBox="0 0 100 100" width="44" height={Math.round(44 / aspect)} aria-hidden="true">
              {collageShapes(id, aspect).map((s, k) => <rect key={k} x={s.x} y={s.y} width={s.width} height={s.height} transform={s.angle ? `rotate(${s.angle} ${s.x + s.width / 2} ${s.y + s.height / 2})` : undefined} />)}
            </svg>
          </button>
        ))}
      </div>
      <button type="button" className="v3-button v3-collage-custom" aria-pressed={!!state.editing} data-testid="v3-collage-custom"
        title={state.editing ? T.collageCustomDoneTip : T.collageCustomTip}
        onClick={() => {
          if (state.editing) { onState({ ...state, editing: false, notes: [] }); return; }
          const made = makeCustom(state.doc, aspect);
          onState({ ...state, doc: made.doc, editing: true, notes: made.notes.map((n) => T[NOTE_WORDS[n]]) });
        }}>{state.editing ? T.collageCustomDone : T.collageCustom}</button>
      {state.editing && <CustomTools state={state} onState={onState} aspect={aspect} />}
      <h3 className="v3-small-heading">{T.collageTemplates}</h3>
      <div className="v3-collage-templates">
        {COLLAGE_TEMPLATE_IDS.map((id) => (
          <button key={id} type="button" className="v3-button" title={T[TEMPLATE_WORDS[id].tip]} data-testid={`v3-collage-template-${id}`}
            onClick={() => {
              const got = applyTemplate(state.doc, id, picks.map((p) => ({ id: p.id, takenAt: p.exif.takenAt })), bestIds(picks, 4));
              const notes = [got.missingSeasons ? say('collageSeasonsMissing', { count: got.missingSeasons }) : '', got.undated ? say('collageUndated', { count: got.undated }) : ''].filter(Boolean);
              onState({ ...state, doc: got.doc, editing: false, notes, bg: undefined });
            }}>{T[TEMPLATE_WORDS[id].label]}</button>
        ))}
      </div>
      <h3 className="v3-small-heading">{T.collagePage}</h3>
      <div className="v3-share-seg" role="radiogroup" aria-label={T.collagePage}>
        {SHARE_PAGES.map((p) => (
          <button key={p} type="button" role="radio" aria-checked={state.page === p}
            onClick={() => onState({ ...state, page: p, doc: changeCollageFormat(state.doc, PAGE_FORMAT[p]) })}>{pageName(p)}</button>
        ))}
      </div>
      {output === 'jpeg' && <p className="v3-small" data-testid="v3-share-sufficiency">
        {say('shapePixels', { width: num(size.width), height: num(size.height) })}
        {enough.least !== null && <> · {enough.enlarged > 0 ? say('suffEnlarged', { count: enough.enlarged }) : sufficiencyWord(enough.least) === 'plenty' ? say('suffPlenty', { times: enough.least }) : T.suffEnough}</>}
      </p>}
      <label className="v3-share-slider">
        <span>{T.collageGap}</span>
        <input type="range" min={0} max={6} step={0.5} value={page.gap} onChange={(event) => onState({ ...state, doc: modifyCollagePage(state.doc, { gap: Number(event.currentTarget.value) }) })} />
        <output>{num(page.gap)}</output>
      </label>
      <h3 className="v3-small-heading">{T.collageBackground}</h3>
      <div className="v3-share-seg" role="radiogroup" aria-label={T.collageBackground}>
        {([['#ffffff', 'bgWhite'], ['#000000', 'bgBlack']] as const).map(([colour, key]) => (
          <button key={colour} type="button" role="radio" aria-checked={bg.kind === 'colour' && page.background === colour && !page.backgroundPhotoId}
            title={key === 'bgWhite' ? T.collageBgWhiteTip : T.collageBgBlackTip} onClick={() => setBg({ kind: 'colour', colour })}>{T[key]}</button>
        ))}
      </div>
      <div className="v3-share-seg" role="group" aria-label={T.collageBackground}>
        <label className="v3-collage-colour" title={T.collageBgColourTip}>
          <span>{T.collageBgColour}</span>
          <input type="color" value={/^#[0-9a-f]{6}$/i.test(page.background) ? page.background : '#ffffff'} aria-label={T.collageBgColourTip}
            onChange={(event) => setBg({ kind: 'colour', colour: event.currentTarget.value })} />
        </label>
        <button type="button" aria-pressed={bg.kind === 'from-photos'} title={T.collageBgFromPhotosTip} onClick={() => { void fromPhotos(); }} data-testid="v3-collage-bg-from-photos">{T.collageBgFromPhotos}</button>
        <button type="button" aria-pressed={bg.kind === 'blurred-photo'} title={T.collageBgPhotoTip} data-testid="v3-collage-bg-photo-button"
          onClick={() => {
            const first = page.slots.find((sl) => sl.photoId)?.photoId ?? picks[0]?.id;
            if (first) setBg(blurredPhotoBackground(first, { fallbackColour: /^#[0-9a-f]{6}$/i.test(page.background) ? page.background : '#ffffff' }));
          }}>{T.collageBgPhoto}</button>
      </div>
      {bg.kind === 'blurred-photo' && (
        <select className="v3-share-select" aria-label={T.collageBgWhich} title={T.collageBgWhich} value={bg.photoId} data-testid="v3-collage-bg-which"
          onChange={(event) => setBg({ ...bg, photoId: event.currentTarget.value })}>
          {picks.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )}
      <h3 className="v3-small-heading">{T.collageSaveAs}</h3>
      <div className="v3-share-seg" role="radiogroup" aria-label={T.collageSaveAs} data-testid="v3-collage-save-as">
        <button type="button" role="radio" aria-checked={output === 'jpeg'} title={T.collageJpegTip} onClick={() => onState({ ...state, output: 'jpeg' })}>{T.collageJpeg}</button>
        <button type="button" role="radio" aria-checked={output === 'pdf'} title={T.collagePdfTip} onClick={() => onState({ ...state, output: 'pdf' })}>{T.collagePdf}</button>
      </div>
      {output === 'pdf' && (
        <>
          <div className="v3-share-seg" role="radiogroup" aria-label={T.collagePdfSize}>
            {PDF_SIZES.map((size) => (
              <button key={size} type="button" role="radio" aria-checked={pdfSize === size} title={T.collagePdfSizeTip} onClick={() => onState({ ...state, pdfSize: size })}>
                {size === 'a4' ? T.pdfA4 : T.pdfA3}
              </button>
            ))}
          </div>
          <p className="v3-muted v3-small"><span>{T.collagePdfNote}</span> · <span title={T.collageBleedTip}>{T.collageBleed}</span></p>
          <p className="v3-small" data-testid="v3-collage-pdf-check" role="status">
            {pdf.unsupported ? T.collagePdfUnsupported : pdf.low > 0 ? say('collagePdfLow', { count: pdf.low }) : pdf.unknown > 0 ? T.collagePdfUnknown : T.collagePdfOk}
          </p>
        </>
      )}
      {output !== 'pdf' && (
        <>
          <label className="v3-check" title={mark ? T.collageMarkTip : T.shareMarkNone}>
            <input type="checkbox" checked={!!state.mark && !!mark} disabled={!mark} onChange={(event) => onState({ ...state, mark: event.currentTarget.checked })} data-testid="v3-collage-mark-on" />
            <span>{T.shareMarkOn}</span>
          </label>
          {!mark && <p className="v3-muted v3-small">{T.shareMarkNone}</p>}
        </>
      )}
      <button type="button" className="v3-button" data-testid="v3-share-fill" onClick={() => {
        const ids = bestIds(picks, page.slots.length);
        let doc = state.doc;
        page.slots.forEach((slot, i) => { doc = placeCollagePhoto(doc, slot.id, ids[i] ?? null); });
        onState({ ...state, doc });
      }}>{T.collageFill}</button>
      <p className="v3-muted v3-small">{T.collageFillNote}</p>
      {footer}
    </div>
  );
}

/** The ✎ Custom layout tools: add and remove frames, save the layout, and use or delete your saved layouts. */
function CustomTools({ state, onState, aspect }: { state: CollageState; onState: (s: CollageState) => void; aspect: number }) {
  const [library, setLibrary] = useState<MyLayouts>(loadMyLayouts);
  const [name, setName] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const keep = (next: MyLayouts) => { setLibrary(next); storeMyLayouts(next); };
  const page = collagePage(state.doc);
  const chosen = state.chosen && page.slots.some((sl) => sl.id === state.chosen) ? state.chosen : null;
  return (
    <div className="v3-collage-tools" data-testid="v3-collage-tools">
      <div className="v3-row">
        <button type="button" className="v3-button" title={T.collageAddFrameTip} data-testid="v3-collage-add-frame"
          onClick={() => onState({ ...state, doc: addFrame(state.doc, aspect) })}>{T.collageAddFrame}</button>
        <button type="button" className="v3-button" title={T.collageRemoveFrameTip} disabled={!chosen} data-testid="v3-collage-remove-frame"
          onClick={() => chosen && onState({ ...state, doc: removeFrame(state.doc, aspect, chosen), chosen: null })}>{T.collageRemoveFrame}</button>
      </div>
      <form className="v3-row" onSubmit={(event) => {
        event.preventDefault();
        const got = saveAsMyLayout(library, pageLayout(state.doc, aspect).layout, name);
        if (!got.ok) {
          setSaid(got.error === 'collage.myLayouts.nameRequired' ? T.collageLayoutNeedsName : got.error === 'collage.myLayouts.full' ? T.collageLayoutsFull : T.collageLayoutNoFrames);
          return;
        }
        keep(got.library);
        setName('');
        setSaid(say('collageLayoutSaved', { name: got.saved.name }));
      }}>
        <input className="v3-share-input" value={name} onChange={(event) => setName(event.currentTarget.value)} aria-label={T.collageMyLayoutName}
          placeholder={T.collageMyLayoutName} title={T.collageMyLayoutName} maxLength={80} data-testid="v3-collage-layout-name" />
        <button type="submit" className="v3-button" title={T.collageSaveLayoutTip} data-testid="v3-collage-save-layout">{T.collageSaveLayout}</button>
      </form>
      {said && <p className="v3-small" role="status">{said}</p>}
      {library.layouts.length > 0 && (
        <>
          <h4 className="v3-small-heading">{T.collageMyLayouts}</h4>
          <ul className="v3-plain-list v3-collage-mine" data-testid="v3-collage-my-layouts">
            {library.layouts.map((saved) => (
              <li key={saved.id} className="v3-row">
                <button type="button" className="v3-button v3-small" title={say('collageUseLayout', { name: saved.name })}
                  onClick={() => {
                    const ids = page.slots.map((sl) => sl.photoId).filter((id): id is string => !!id);
                    onState({ ...state, doc: setLayout(state.doc, useMyLayout(saved, ids).layout), chosen: null });
                  }}>{say('collageUseLayout', { name: saved.name })}</button>
                <button type="button" className="v3-button v3-small" title={say('collageDeleteLayout', { name: saved.name })} aria-label={say('collageDeleteLayout', { name: saved.name })}
                  onClick={() => keep(deleteMyLayout(library, saved.id))}>✕</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
