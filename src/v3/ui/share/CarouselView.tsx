/**
 * Share › Carousel: "One wide photo, split seamlessly" (the base frame cut into N touching panels; joins kept off the
 * subject where the picture allows, a ⚠ and words when not) or "Several photos in order" (each framed in the panel's
 * shape round its subject). Panel count − / +, panel shape 4:5 / 1:1 / 9:16, a swipe preview (← → or swipe), and every
 * panel saved at its own pixels: never made larger than the photo gives.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CAROUSEL_ASPECT, MAX_PANELS, MIN_PANELS, cleanPanels, movePhoto, planCarousel, stripOffset, type CarouselShape } from '../../../core/carouselSplit';
import { planShape } from '../../../core/shareShapes';
import type { V3Photo } from '../../contract';
import { Icon } from '../Icons';
import { photoBase, sourceCut, WHOLE, type PhotoBase } from '../sharePlan';
import { T, num, say } from '../text';
import { loadImage } from './shareDraw';

export type CarouselHow = 'wide' | 'several';

export interface CarouselSettings { how: CarouselHow; panels: number; shape: CarouselShape; keepOff: boolean; offset: number | null; order: string[] }
const baseCache = new WeakMap<V3Photo, PhotoBase>();
const baseOf = (photo: V3Photo): PhotoBase => { let base = baseCache.get(photo); if (!base) { base = photoBase(photo); baseCache.set(photo, base); } return base; };
export const DEFAULT_CAROUSEL: CarouselSettings = { how: 'wide', panels: 3, shape: '45', keepOff: true, offset: null, order: [] };

/** A panel: which photo, and its rectangle in whole pixels of that photo's base frame. */
export interface CarouselPanel { photo: V3Photo; cut: (base: PhotoBase) => { x: number; y: number; width: number; height: number } | null }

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

function shapeCut(settings: CarouselSettings) {
  return (base: PhotoBase) => {
    const plan = planShape({ id: 'panel', preset: 'custom', aspect: CAROUSEL_ASPECT[settings.shape] }, base.width, base.height, base.subject);
    return plan ? { x: plan.rect.x, y: plan.rect.y, width: plan.rect.width, height: plan.rect.height } : null;
  };
}

/** The panels a carousel saves, in order. */
export function carouselPanels(settings: CarouselSettings, current: V3Photo | null, picks: readonly V3Photo[]): CarouselPanel[] {
  if (settings.how === 'wide') {
    if (!current) return [];
    return Array.from({ length: cleanPanels(settings.panels) }, (_, i) => ({ photo: current, cut: wideCut(settings, i) }));
  }
  const byId = new Map(picks.map((p) => [p.id, p]));
  return settingsOrder(settings, picks).map((id) => byId.get(id)).filter((p): p is V3Photo => !!p).map((photo) => ({ photo, cut: shapeCut(settings) }));
}

const settingsOrder = (settings: CarouselSettings, picks: readonly V3Photo[]) =>
  (settings.order.length ? settings.order : picks.slice(0, settings.panels).map((p) => p.id)).filter((id) => picks.some((p) => p.id === id));

function PanelCanvas({ photo, base, cut, width, label }: { photo: V3Photo; base: PhotoBase; cut: { x: number; y: number; width: number; height: number } | null; width: number; label: string }) {
  const image = useImage(photo);
  const ref = useRef<HTMLCanvasElement>(null);
  const height = cut ? Math.round(width * (cut.height / cut.width)) : width;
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
  }, [image, cut, base, width, height]);
  return image ? <canvas ref={ref} style={{ width, height }} className="v3-share-panel-img" role="img" aria-label={label} />
    : <div className="v3-share-waiting" style={{ width, height }}>{T.sharePreviewWaiting}</div>;
}

export function CarouselView({ settings, onSettings, current, picks, phone }: {
  settings: CarouselSettings; onSettings: (s: CarouselSettings) => void; current: V3Photo | null; picks: readonly V3Photo[]; phone: boolean;
}) {
  const [at, setAt] = useState(0);
  const panels = carouselPanels(settings, current, picks);
  const count = panels.length;
  useEffect(() => { if (at >= count) setAt(Math.max(0, count - 1)); }, [at, count]);
  // One base per photo object (a WeakMap): the same photo gives the same base, so the panel canvases redraw only when
  // a photo really changes, not on every snapshot tick.
  const bases = new Map(panels.map((p) => [p.photo.id, baseOf(p.photo)]));
  const wide = settings.how === 'wide' && current ? planCarousel({ width: bases.get(current.id)!.width, height: bases.get(current.id)!.height, panels: settings.panels, panelAspect: CAROUSEL_ASPECT[settings.shape], subject: bases.get(current.id)!.subject, keepOffJoins: settings.keepOff, offset: settings.offset }) : null;
  const swipe = useRef<number | null>(null);
  const stripWidth = phone ? 340 : 720;
  const panelWidth = Math.floor(stripWidth / Math.max(1, count));
  const firstCut = panels[0] ? panels[0].cut(bases.get(panels[0].photo.id)!) : null;
  const preview = panels[at];

  return (
    <div className="v3-share-carousel" data-testid="v3-share-carousel">
      <div className="v3-share-strip" aria-label={T.shareModeCarousel} role="group">
        {panels.map((panel, i) => {
          const base = bases.get(panel.photo.id)!;
          return (
            <div key={`${panel.photo.id}-${i}`} className="v3-share-strip-panel">
              <PanelCanvas photo={panel.photo} base={base} cut={panel.cut(base)} width={panelWidth} label={say('carouselPanelOf', { index: i + 1, total: count })} />
              <span className="v3-share-panel-number" aria-hidden="true">{i + 1}</span>
            </div>
          );
        })}
      </div>
      {wide && (
        <ul className="v3-plain-list v3-share-joins" data-testid="v3-share-joins">
          {wide.joins.some((j) => j.onSubject)
            ? wide.joins.map((j, i) => (j.onSubject ? <li key={i}>{say('carouselJoinWarn', { n: i + 1 })}</li> : null))
            : <li><Icon name="tick" size={14} /> {T.carouselJoinsOk}</li>}
        </ul>
      )}
      {firstCut && <p className="v3-muted v3-small">{say('carouselEach', { width: num(firstCut.width), height: num(firstCut.height) })}</p>}
      {preview && (
        <section className="v3-share-swipe" aria-label={T.carouselPreview}>
          <h3 className="v3-small-heading">{T.carouselPreview}</h3>
          <div className="v3-share-swipe-stage" tabIndex={0} role="group" aria-roledescription="carousel" aria-label={say('carouselPanelOf', { index: at + 1, total: count })}
            onKeyDown={(event) => { if (event.key === 'ArrowLeft') { event.preventDefault(); setAt((a) => Math.max(0, a - 1)); } if (event.key === 'ArrowRight') { event.preventDefault(); setAt((a) => Math.min(count - 1, a + 1)); } }}
            onPointerDown={(event) => { swipe.current = event.clientX; }}
            onPointerUp={(event) => { const from = swipe.current; swipe.current = null; if (from === null) return; const dx = event.clientX - from; if (Math.abs(dx) > 50) setAt((a) => Math.max(0, Math.min(count - 1, a + (dx < 0 ? 1 : -1)))); }}>
            <button type="button" className="v3-icon-button" aria-label={T.carouselPrevPanel} disabled={at === 0} onClick={() => setAt(at - 1)}><Icon name="left" /></button>
            <PanelCanvas photo={preview.photo} base={bases.get(preview.photo.id)!} cut={preview.cut(bases.get(preview.photo.id)!)} width={phone ? 240 : 300} label={say('carouselPanelOf', { index: at + 1, total: count })} />
            <button type="button" className="v3-icon-button" aria-label={T.carouselNextPanel} disabled={at >= count - 1} onClick={() => setAt(at + 1)}><Icon name="right" /></button>
          </div>
          <p className="v3-muted v3-small" aria-live="polite">{say('carouselPanelOf', { index: at + 1, total: count })}</p>
        </section>
      )}
      {settings.how === 'several' && count < 2 && <p role="status">{T.carouselNeedTwo}</p>}
      {wide && current && settings.how === 'wide' && wide.strip.width < bases.get(current.id)!.width && (
        <label className="v3-share-slider">
          <span>{T.carouselSlide}</span>
          <input type="range" min={-1} max={1} step={0.01} value={settings.offset ?? stripOffset(wide, bases.get(current.id)!.width)}
            onChange={(event) => onSettings({ ...settings, offset: Number(event.currentTarget.value) })} />
        </label>
      )}
    </div>
  );
}

/** The Carousel's panel in the dock: how, panel count and shape, joins, and the photos in order. */
export function CarouselPanelControls({ settings, onSettings, picks, footer }: { settings: CarouselSettings; onSettings: (s: CarouselSettings) => void; picks: readonly V3Photo[]; footer: ReactNode }) {
  const order = settingsOrder(settings, picks);
  const set = (patch: Partial<CarouselSettings>) => onSettings({ ...settings, ...patch });
  return (
    <div className="v3-share-carousel-panel">
      <div className="v3-share-seg v3-share-seg-stack" role="radiogroup" aria-label={T.carouselHow}>
        {(['wide', 'several'] as const).map((how) => (
          <button key={how} type="button" role="radio" aria-checked={settings.how === how} onClick={() => set({ how, offset: null })}>
            {how === 'wide' ? T.carouselOneWide : T.carouselSeveral}
          </button>
        ))}
      </div>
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
