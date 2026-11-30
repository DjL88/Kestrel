/**
 * Bursts settled at a glance (B, or "Open the burst"): the top three frames side by side at 100% on the subject, each
 * a 1:1 crop of the camera's own full-size preview (or the picture file) cut by the engine's focus-crop path round the
 * same place (src/v3/ui/burstView.ts → src/core/burstCompare.ts). Under each: up to three plain reasons, then Keep,
 * Not this and stars. ← → move between the frames; P/F keep, X not this, U undecided, 1–5 stars act on the current
 * frame; Esc or B closes. Nothing here decides on its own and nothing is claimed about eyes: it says they were not
 * checked. The order and reasons are fixed when it opens, so a keep never moves a frame under the person's finger.
 * It covers the whole window, so the pictures and the decisions under them fit without scrolling. On a phone the frames
 * sit in a row that scrolls sideways, and the current frame's decisions are in the thumb row.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { V3Engine, V3FocusCrop, V3Photo } from '../contract';
import type { CropAnchor } from '../../core/burstCompare';
import type { BurstTile, BurstView } from './burstView';
import { Icon } from './Icons';
import { chooseKeyAction } from './keys';
import { keyContext } from './keyContext';
import { T, known, say, type TextKey } from './text';
import { useMedia } from './useMedia';

const ANCHOR_WORD: Record<CropAnchor, TextKey> = {
  subject: 'bcOnSubject', focusBox: 'bcOnFocus', aligned: 'bcLinedUp', sameFraming: 'bcSameFraming', centre: 'bcOnMiddle',
};

type CropState = { kind: 'loading' } | { kind: 'none' } | { kind: 'ready'; crop: V3FocusCrop };

/**
 * On-screen size of one square tile in CSS pixels, from the room there is: three across on a computer, one at a time
 * on a phone, and short enough that the words and decisions under it stay in view without scrolling.
 */
export function tileSize(width: number, height: number, phone: boolean): number {
  if (!Number.isFinite(width) || width <= 0) return 240;
  const byWidth = phone ? width - 56 : Math.floor((width - 2 * 16) / 3) - 18;
  // Under the picture: the frame line, the anchor, up to three reasons, and (on a computer) Keep / Not this and stars.
  const below = phone ? 110 : 270;
  const byHeight = Number.isFinite(height) && height > 0 ? height - below : Infinity;
  return Math.max(140, Math.min(phone ? 360 : 480, byWidth, byHeight));
}

function CropCanvas({ crop, label }: { crop: V3FocusCrop; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const { bitmap } = crop;
    element.width = bitmap.width;
    element.height = bitmap.height;
    // One picture pixel per device pixel: the real 100%.
    const ratio = window.devicePixelRatio || 1;
    element.style.width = `${bitmap.width / ratio}px`;
    element.style.height = `${bitmap.height / ratio}px`;
    element.getContext('2d')?.drawImage(bitmap, 0, 0);
  }, [crop]);
  return <canvas ref={canvas} role="img" aria-label={label} data-testid="v3-burst-canvas" />;
}

function Stars({ engine, photo }: { engine: V3Engine; photo: V3Photo }) {
  return (
    <div className="v3-rate v3-burst-stars" role="group" aria-label={T.rating} title={T.bcTipStars}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" className="v3-star" aria-pressed={photo.rating === n} aria-label={say('rateStars', { count: n })}
          onClick={() => engine.setRating(photo.id, photo.rating === n ? 0 : n)}>
          <Icon name={n <= photo.rating ? 'starFilled' : 'star'} size={20} />
        </button>
      ))}
    </div>
  );
}

function Decisions({ engine, photo }: { engine: V3Engine; photo: V3Photo }) {
  return (
    <div className="v3-burst-decide" data-testid="v3-burst-decide">
      <div className="v3-decide" role="group" aria-label={T.chDecideLabel}>
        <button type="button" className="v3-button v3-keep" aria-pressed={photo.decision === 'keep'} aria-keyshortcuts="P F" title={T.bcTipKeep}
          onClick={() => engine.setDecision(photo.id, 'keep')}>
          <Icon name="keep" /><span>{T.chKeep}</span>
        </button>
        <button type="button" className="v3-button v3-reject" aria-pressed={photo.decision === 'reject'} aria-keyshortcuts="X" title={T.bcTipNotThis}
          onClick={() => engine.setDecision(photo.id, 'reject')}>
          <Icon name="reject" /><span>{T.bcNotThis}</span>
        </button>
      </div>
      <Stars engine={engine} photo={photo} />
    </div>
  );
}

export function BurstCompare({ engine, photos, view, phone, onClose }: {
  engine: V3Engine;
  /** Live photos by id, so decisions show at once. */
  photos: ReadonlyMap<string, V3Photo>;
  view: BurstView;
  phone: boolean;
  onClose: (currentId: string | null) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const reduced = useMedia('(prefers-reduced-motion: reduce)');
  const [current, setCurrent] = useState(0);
  const [tile, setTile] = useState(0);
  const [crops, setCrops] = useState<Record<string, CropState>>({});
  const tiles = useMemo(() => view.tiles.filter((t) => photos.has(t.id)), [view, photos]);
  const currentTile: BurstTile | undefined = tiles[Math.min(current, tiles.length - 1)];
  const currentPhoto = currentTile ? photos.get(currentTile.id) ?? null : null;

  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    const top = row.current?.getBoundingClientRect().top ?? 0;
    const bottom = phone ? (root.current?.querySelector('.v3-burst-thumb')?.getBoundingClientRect().top ?? 0) : (root.current?.getBoundingClientRect().bottom ?? 0);
    setTile(tileSize(row.current?.clientWidth ?? 0, bottom - top, phone));
  }, [phone]);

  // The 100% crops, cut once per open (and again only if the tile size changes).
  const ids = tiles.map((t) => t.id).join('|');
  useEffect(() => {
    if (!tile) return undefined;
    let live = true;
    const shown: V3FocusCrop[] = [];
    const size = Math.round(tile * (window.devicePixelRatio || 1));
    setCrops(Object.fromEntries(tiles.map((t) => [t.id, { kind: 'loading' } as CropState])));
    for (const t of tiles) {
      engine.focusCrop(t.id, size, t.centre).then((crop) => {
        if (!live) { crop?.bitmap.close(); return; }
        if (crop) shown.push(crop);
        setCrops((now) => ({ ...now, [t.id]: crop ? { kind: 'ready', crop } : { kind: 'none' } }));
      }).catch(() => { if (live) setCrops((now) => ({ ...now, [t.id]: { kind: 'none' } })); });
    }
    return () => { live = false; for (const crop of shown) crop.bitmap.close(); };
    // Keyed on the frame ids, not the live photos: a keep or a star must not cut the crops again.
  }, [engine, ids, tile]);

  // On a phone the current frame scrolls into view.
  useEffect(() => {
    if (!phone || !currentTile) return;
    const element = row.current?.querySelector<HTMLElement>(`[data-burst-id="${CSS.escape(currentTile.id)}"]`);
    element?.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  }, [phone, currentTile, reduced]);

  const close = () => onClose(currentTile?.id ?? null);
  const step = (by: number) => setCurrent((index) => Math.max(0, Math.min(tiles.length - 1, index + by)));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') return;
    // Everything else stays here: the grid behind never acts while the compare is open.
    event.stopPropagation();
    const action = chooseKeyAction(event, keyContext(event.target));
    if (!action) return;
    switch (action.type) {
      case 'closeLarge': case 'toggleBurst': event.preventDefault(); close(); break;
      case 'move': event.preventDefault(); step(action.dx || action.dy); break;
      case 'first': event.preventDefault(); setCurrent(0); break;
      case 'last': event.preventDefault(); setCurrent(tiles.length - 1); break;
      case 'decision': event.preventDefault(); if (currentPhoto) engine.setDecision(currentPhoto.id, action.value); break;
      case 'rating': event.preventDefault(); if (currentPhoto) engine.setRating(currentPhoto.id, action.value); break;
      default: break;
    }
  };

  const notes = view.notes.map((note) => known(note)).filter((text): text is string => Boolean(text));
  return (
    <div ref={root} className={`v3-burst${phone ? ' is-phone' : ''}`} role="region" aria-label={T.bcLabel} tabIndex={-1}
      onKeyDown={onKeyDown} data-testid="v3-burst-compare">
      <div className="v3-burst-bar">
        <h2 className="v3-burst-title">{T.bcTitle}</h2>
        <span className="v3-muted" data-testid="v3-burst-of">{say('bcOf', { shown: tiles.length, count: view.of })}</span>
        <span className="v3-burst-spacer" />
        <button type="button" className="v3-button" onClick={close} title={T.bcTipClose} aria-keyshortcuts="Escape B">
          <Icon name="left" /><span>{T.bcClose}</span>{!phone && <kbd>Esc</kbd>}
        </button>
      </div>
      {notes.length > 0 && <p className="v3-burst-notes v3-muted" data-testid="v3-burst-notes">{notes.join(' · ')}</p>}

      {tiles.length === 0 ? <p className="v3-muted">{T.bcNotMeasured}</p> : (
        <div ref={row} className="v3-burst-row" role="list" style={tile ? { ['--v3-burst-tile' as string]: `${tile}px` } : undefined}>
          {tiles.map((t, i) => {
            const photo = photos.get(t.id)!;
            const state = crops[t.id] ?? { kind: 'loading' };
            const reasons = t.reasons.map((key) => known(key)).filter((text): text is string => Boolean(text));
            const label = say('bcFrameLabel', { rank: i + 1, shown: tiles.length, name: photo.name });
            const isCurrent = i === current;
            return (
              <article key={t.id} role="listitem" className={`v3-burst-frame${isCurrent ? ' is-current' : ''}`} aria-label={label}
                aria-current={isCurrent ? 'true' : undefined} data-burst-id={t.id} data-testid="v3-burst-frame" onPointerDown={() => setCurrent(i)}>
                <p className="v3-burst-frame-head">
                  <strong>{isCurrent && <span aria-hidden="true">▸ </span>}{say('bcFrame', { rank: i + 1 })}</strong>
                  <span className="v3-burst-name">{photo.name}</span>
                </p>
                <div className="v3-burst-crop">
                  {state.kind === 'ready' && <CropCanvas crop={state.crop} label={label} />}
                  {state.kind === 'loading' && <span className="v3-muted">{T.bcLoading}</span>}
                  {state.kind === 'none' && <span className="v3-muted">{T.bcNoCrop}</span>}
                </div>
                {/* The words sit under the picture, never on it. */}
                <p className="v3-burst-anchor v3-muted" data-testid="v3-burst-anchor">{T[ANCHOR_WORD[t.anchor]]}</p>
                {reasons.length > 0 ? (
                  <ul className="v3-reasons v3-burst-reasons" data-testid="v3-burst-reasons">
                    {reasons.map((reason) => <li key={reason}><Icon name="tick" size={14} /><span>{reason}</span></li>)}
                  </ul>
                ) : <p className="v3-muted v3-burst-reasons" data-testid="v3-burst-reasons">{T.bcNothing}</p>}
                {!phone && <Decisions engine={engine} photo={photo} />}
              </article>
            );
          })}
        </div>
      )}

      {phone && currentPhoto ? (
        <div className="v3-burst-thumb" data-testid="v3-burst-thumb">
          <div className="v3-burst-steps">
            <button type="button" className="v3-button v3-burst-step" onClick={() => step(-1)} disabled={current <= 0}
              aria-label={T.bcPrevious} title={T.bcTipPrevious}><Icon name="left" /></button>
            <strong aria-live="polite">{say('bcFrame', { rank: current + 1 })}</strong>
            <button type="button" className="v3-button v3-burst-step" onClick={() => step(1)} disabled={current >= tiles.length - 1}
              aria-label={T.bcNext} title={T.bcTipNext}><Icon name="right" /></button>
          </div>
          <Decisions engine={engine} photo={currentPhoto} />
        </div>
      ) : <p className="v3-keys">{T.bcKeys}</p>}
    </div>
  );
}
