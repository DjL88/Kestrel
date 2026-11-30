/**
 * The picks on Edit, two ways:
 * - `PicksGrid` (▦ Picks, G): the main way round the set. A grid of the picks only, each with its status in words
 *   (Ready, Editing, Waiting, Needs a look, Could not edit); Enter or a click opens one, Esc closes it, focus returns.
 * - `PicksList`: the optional filmstrip beside the photo, off by default (F6), the same words.
 * The photo on screen is outlined and marked "Showing" in words as well.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import type { V3Photo } from '../contract';
import { pickStatus } from './editStatus';
import { Icon } from './Icons';
import { copyNumberOf } from './canvasTools';
import { T, say } from './text';
import { useReducedMotion } from './useMedia';

function PickButton({ photo, current, onChoose }: { photo: V3Photo; current: boolean; onChoose: (id: string) => void }) {
  const status = pickStatus(photo);
  return (
    <button type="button" className="v3-pick" aria-current={current ? 'true' : undefined} onClick={() => onChoose(photo.id)} data-pick={photo.id}>
      <span className="v3-pick-thumb">{photo.thumbUrl && <img src={photo.thumbUrl} alt="" loading="lazy" draggable={false} />}</span>
      <span className="v3-pick-text">
        <span className="v3-pick-name">{photo.name}</span>
        {copyNumberOf(photo) && <span className="v3-copy-badge" data-testid="v3-copy-badge">{say('copyLabel', { n: copyNumberOf(photo)! })}</span>}
        <span className={`v3-status v3-pick-status is-${status.kind}`}>
          <Icon name={current ? 'eye' : status.icon} size={14} /><span>{current ? T.statusShowing : status.word}</span>
        </span>
      </span>
    </button>
  );
}

export function PicksList({ picks, currentId, onChoose }: { picks: readonly V3Photo[]; currentId: string | null; onChoose: (id: string) => void }) {
  const list = useRef<HTMLOListElement>(null);
  const still = useReducedMotion();
  useEffect(() => {
    const button = list.current?.querySelector<HTMLElement>('[aria-current="true"]');
    button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: still ? 'auto' : 'smooth' });
  }, [currentId, still]);
  return (
    <nav className="v3-picks v3-filmstrip" aria-label={T.filmstrip} data-testid="v3-filmstrip">
      <ol ref={list}>
        {picks.map((photo) => <li key={photo.id}><PickButton photo={photo} current={photo.id === currentId} onChoose={onChoose} /></li>)}
      </ol>
    </nav>
  );
}

export function PicksGrid({ picks, currentId, onChoose, onClose, children }: {
  picks: readonly V3Photo[];
  currentId: string | null;
  onChoose: (id: string) => void;
  onClose: () => void;
  /** Shown under the picks: Edit puts its summary of all picks here (how they were picked, Send to Swipe to judge). */
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    (box.current?.querySelector<HTMLElement>('[aria-current="true"]') ?? box.current?.querySelector<HTMLElement>('button'))?.focus();
    return () => { back?.focus?.(); };
  }, []);
  return (
    <div className="v3-picks-grid-scrim" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="v3-picks-grid" role="dialog" aria-modal="true" aria-labelledby="v3-picks-grid-title" ref={box} data-testid="v3-picks-grid"
        onKeyDown={(event) => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
          if (event.key === 'Tab') {
            const items = [...(box.current?.querySelectorAll<HTMLElement>('button') ?? [])];
            const at = items.indexOf(document.activeElement as HTMLElement);
            if (event.shiftKey && at <= 0) { event.preventDefault(); items[items.length - 1]?.focus(); }
            else if (!event.shiftKey && at === items.length - 1) { event.preventDefault(); items[0]?.focus(); }
          }
        }}>
        <div className="v3-picks-grid-head">
          <h2 id="v3-picks-grid-title">{T.picksGridTitle}</h2>
          <button type="button" className="v3-button" onClick={onClose} aria-keyshortcuts="Escape">{T.picksGridClose}</button>
        </div>
        <ol className="v3-picks-grid-list">
          {picks.map((photo) => (
            <li key={photo.id}><PickButton photo={photo} current={photo.id === currentId} onChoose={(id) => { onChoose(id); onClose(); }} /></li>
          ))}
        </ol>
        {children}
      </div>
    </div>
  );
}
