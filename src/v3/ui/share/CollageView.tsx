/**
 * Share › Collage, on V2's collage engine (src/core/collage.ts: layouts, windows, framing in a window; the saved page is
 * drawn by collagePageRender.ts with the same window geometry, `collageSlotPlacement`). Layouts are offered by how many
 * photos there are; drag a pick onto a cell (or tap a cell, then a pick), drag one cell onto another to swap; drag in
 * a cell to move the photo and pinch, the wheel or − / + to zoom it. Page sizes Instagram 4:5, Square and Print A4,
 * each with its pixel sufficiency in words; gap and background; "Fill from my best" (one per part of the day).
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  changeCollageFormat, changeCollageTemplate, collagePage, collageShapes, collageSlotPlacement, createCollage, modifyCollagePage,
  placeCollagePhoto, setCollageSlotFraming, type CollageDocument, type CollageTemplate,
} from '../../../core/collage';
import { fillFromBest, layoutsFor, pagePixels, PAGE_FORMAT, SHARE_PAGES, sufficiency, sufficiencyWord, windowPixels, type SharePage } from '../../../core/shareCollage';
import type { V3Photo } from '../../contract';
import { photoBase } from '../sharePlan';
import { T, num, say, type TextKey } from '../text';

const PAGE_WORDS: Record<SharePage, TextKey> = { ig45: 'pageIg45', square: 'pageSquare', a4: 'pageA4' };
export const pageName = (page: SharePage) => T[PAGE_WORDS[page]];

export interface CollageState { doc: CollageDocument; page: SharePage }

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

export function CollageView({ state, onState, picks, phone }: { state: CollageState; onState: (s: CollageState) => void; picks: readonly V3Photo[]; phone: boolean }) {
  const page = collagePage(state.doc);
  const photos = new Map(picks.map((p) => [p.id, p]));
  const [chosenCell, setChosenCell] = useState<string | null>(null);
  const size = pagePixels(state.page);
  const width = phone ? 320 : 460;
  const height = Math.round(width * (size.height / size.width));
  const setDoc = (doc: CollageDocument) => onState({ ...state, doc });
  const place = (slotId: string, photoId: string) => {
    const from = page.slots.find((s) => s.photoId === photoId && s.id !== slotId);
    const target = page.slots.find((s) => s.id === slotId);
    let doc = placeCollagePhoto(state.doc, slotId, photoId);
    // A pick already on the page swaps places with what was in the cell.
    if (from) doc = placeCollagePhoto(doc, from.id, target?.photoId ?? null);
    setDoc(doc);
  };
  const swap = (a: string, b: string) => {
    const sa = page.slots.find((s) => s.id === a), sb = page.slots.find((s) => s.id === b);
    if (!sa || !sb) return;
    setDoc(placeCollagePhoto(placeCollagePhoto(state.doc, a, sb.photoId), b, sa.photoId));
  };

  return (
    <div className="v3-share-collage" data-testid="v3-share-collage">
      <div className="v3-share-page" style={{ width, height, background: page.background }} role="group" aria-label={pageName(state.page)}>
        {page.slots.map((slot, i) => (
          <Cell key={slot.id} n={i + 1} slot={slot} gap={page.gap} photo={slot.photoId ? photos.get(slot.photoId) ?? null : null} pageWidth={width} pageHeight={height}
            chosen={chosenCell === slot.id}
            onChoose={() => setChosenCell((c) => (c === slot.id ? null : slot.id))}
            onDropPick={(photoId) => place(slot.id, photoId)}
            onDropCell={(other) => swap(other, slot.id)}
            onFrame={(framing) => setDoc(setCollageSlotFraming(state.doc, slot.id, framing))} />
        ))}
      </div>
      <p className="v3-muted v3-small">{T.collageHint}</p>
      <h3 className="v3-small-heading">{T.collagePicks}</h3>
      <ul className="v3-share-picks" aria-label={T.collagePicks}>
        {picks.map((photo) => (
          <li key={photo.id}>
            <button type="button" className="v3-share-pick" draggable
              onDragStart={(event) => { event.dataTransfer.setData('text/x-inflight-pick', photo.id); event.dataTransfer.effectAllowed = 'copy'; }}
              onClick={() => { if (chosenCell) { place(chosenCell, photo.id); setChosenCell(null); } }}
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
export function CollagePanelControls({ state, onState, picks, footer }: { state: CollageState; onState: (s: CollageState) => void; picks: readonly V3Photo[]; footer: ReactNode }) {
  const page = collagePage(state.doc);
  const filled = page.slots.filter((s) => s.photoId).length || page.slots.length;
  const layouts = layoutsFor(filled);
  const photos = new Map(picks.map((p) => [p.id, p]));
  const enough = pageSufficiency(state, photos);
  const size = pagePixels(state.page);
  const aspect = size.width / size.height;
  return (
    <div className="v3-share-collage-panel">
      <h3 className="v3-small-heading">{T.collageLayouts} · {say('collageFor', { count: filled })}</h3>
      <div className="v3-share-layouts" role="radiogroup" aria-label={T.collageLayouts}>
        {[...new Set<CollageTemplate>([...layouts, 'triptych', 'grid', 'editorial', 'hero'])].slice(0, 6).map((id, i) => (
          <button key={id} type="button" role="radio" aria-checked={page.template === id} className="v3-share-layout"
            aria-label={say('collageLayoutName', { n: i + 1, count: collageShapes(id).length })} title={say('collageLayoutName', { n: i + 1, count: collageShapes(id).length })}
            onClick={() => onState({ ...state, doc: changeCollageTemplate(state.doc, id) })}>
            <svg viewBox="0 0 100 100" width="44" height={Math.round(44 / aspect)} aria-hidden="true">
              {collageShapes(id, aspect).map((s, k) => <rect key={k} x={s.x} y={s.y} width={s.width} height={s.height} transform={s.angle ? `rotate(${s.angle} ${s.x + s.width / 2} ${s.y + s.height / 2})` : undefined} />)}
            </svg>
          </button>
        ))}
      </div>
      <h3 className="v3-small-heading">{T.collagePage}</h3>
      <div className="v3-share-seg" role="radiogroup" aria-label={T.collagePage}>
        {SHARE_PAGES.map((p) => (
          <button key={p} type="button" role="radio" aria-checked={state.page === p}
            onClick={() => onState({ page: p, doc: changeCollageFormat(state.doc, PAGE_FORMAT[p]) })}>{pageName(p)}</button>
        ))}
      </div>
      <p className="v3-small" data-testid="v3-share-sufficiency">
        {say('shapePixels', { width: num(size.width), height: num(size.height) })}
        {enough.least !== null && <> · {enough.enlarged > 0 ? say('suffEnlarged', { count: enough.enlarged }) : sufficiencyWord(enough.least) === 'plenty' ? say('suffPlenty', { times: enough.least }) : T.suffEnough}</>}
      </p>
      <label className="v3-share-slider">
        <span>{T.collageGap}</span>
        <input type="range" min={0} max={6} step={0.5} value={page.gap} onChange={(event) => onState({ ...state, doc: modifyCollagePage(state.doc, { gap: Number(event.currentTarget.value) }) })} />
        <output>{num(page.gap)}</output>
      </label>
      <h3 className="v3-small-heading">{T.collageBackground}</h3>
      <div className="v3-share-seg" role="radiogroup" aria-label={T.collageBackground}>
        {([['#ffffff', 'bgWhite'], ['#000000', 'bgBlack']] as const).map(([colour, key]) => (
          <button key={colour} type="button" role="radio" aria-checked={page.background === colour} onClick={() => onState({ ...state, doc: modifyCollagePage(state.doc, { background: colour }) })}>{T[key]}</button>
        ))}
      </div>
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
