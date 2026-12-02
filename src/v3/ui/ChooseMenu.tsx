/**
 * Choose's photo menu: right-click a photo, long-press it on touch, or press the menu key (Shift+F10) on the selected
 * one. "Edit" comes first (owner, 30 Nov: "If I click on an image in Choose, I want to be able jump that straight to
 * edit"), then the owner-approved board's groups (1 Dec: "right click for actions (rate, flag, change decision, edit
 * etc)"): Decide (Keep, Set aside, Undecided, the photo's own one ticked), Stars (1 to 5; the photo's own top star again
 * removes them), then Open the burst when it is one, and Select. Arrow keys move (Left and Right along the stars), Esc
 * closes and gives focus back to the grid. Never decides on its own: every item is the person's click.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { V3Decision, V3Photo } from '../contract';
import { Icon, type IconName } from './Icons';
import { T, say, type TextKey } from './text';

export type ChooseMenuAction =
  | { type: 'edit' } | { type: 'large' } | { type: 'select' } | { type: 'burst' } | { type: 'editNext' }
  | { type: 'decision'; value: V3Decision }
  | { type: 'rating'; value: number };

type Item = { id: string; action: ChooseMenuAction; word: TextKey; tip: TextKey; icon: IconName; keys?: string };

const TOP: readonly Item[] = [
  { id: 'edit', action: { type: 'edit' }, word: 'cmEdit', tip: 'cmTipEdit', icon: 'edit', keys: 'Enter' },
  { id: 'large', action: { type: 'large' }, word: 'cmLarge', tip: 'cmTipLarge', icon: 'choose', keys: 'Space' },
];
const DECIDE: readonly (Item & { value: V3Decision })[] = [
  { id: 'keep', value: 'keep', action: { type: 'decision', value: 'keep' }, word: 'chKeep', tip: 'chTipKeep', icon: 'keep', keys: 'P' },
  { id: 'setAside', value: 'reject', action: { type: 'decision', value: 'reject' }, word: 'chSetAside', tip: 'chTipSetAside', icon: 'reject', keys: 'X' },
  { id: 'undecided', value: null, action: { type: 'decision', value: null }, word: 'cmdUndecided', tip: 'cmTipUndecided', icon: 'waiting', keys: 'U' },
];
/** "Edit this next" (owner, 2 Dec: "no jump queue options"): a pick still waiting goes to the front of Edit's queue. */
const EDIT_NEXT: Item = { id: 'editNext', action: { type: 'editNext' }, word: 'cmEditNext', tip: 'cmTipEditNext', icon: 'edit' };

/**
 * Offered only where it does something: on a pick whose edit is not done or under way, while Edit has a queue at all
 * (pure, tested). Left out otherwise, never greyed out.
 */
export function offersEditNext(photo: Pick<V3Photo, 'picked' | 'edit'>, editsQueued: boolean): boolean {
  const status = photo.edit.status;
  return editsQueued && photo.picked && (status === 'none' || status === 'queued' || status === 'failed');
}

const BURST: Item = { id: 'burst', action: { type: 'burst' }, word: 'chOpenBurst', tip: 'cmTipBurst', icon: 'burst', keys: 'B' };
const SELECT: Item = { id: 'select', action: { type: 'select' }, word: 'cmSelect', tip: 'cmTipSelect', icon: 'tick' };

/** The stars a press on star `n` gives: the photo's own top star again removes them (pure, tested). */
export function starsFor(n: number, current: number): number {
  return n === current ? 0 : n;
}

/** Keep a menu of this size inside the window (pure, tested). */
export function menuPosition(at: { x: number; y: number }, size: { width: number; height: number }, view: { width: number; height: number }) {
  const margin = 8;
  return {
    left: Math.max(margin, Math.min(at.x, view.width - size.width - margin)),
    top: Math.max(margin, Math.min(at.y, view.height - size.height - margin)),
  };
}

export function ChooseMenu({ photo, at, showKeys, onAction, onClose, editNext = false }: {
  photo: V3Photo;
  /** Offer "Edit this next" (offersEditNext). */
  editNext?: boolean;
  at: { x: number; y: number };
  showKeys: boolean;
  onAction: (action: ChooseMenuAction) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number }>({ left: at.x, top: at.y });

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    setPlace(menuPosition(at, { width: element.offsetWidth, height: element.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }));
    element.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  }, [at]);

  useEffect(() => {
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) onClose(); };
    const leave = () => onClose();
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', leave);
    return () => { document.removeEventListener('pointerdown', away, true); window.removeEventListener('resize', leave); };
  }, [onClose]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The menu's keys stay in the menu: Choose's own keys never act while it is open.
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); onClose(); return; }
    const now = document.activeElement as HTMLButtonElement | null;
    // Left and Right move along the stars; Up and Down treat the star row as one stop.
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const row = now?.closest('.v3-menu-stars');
      if (!row) return;
      event.preventDefault();
      const stars = [...row.querySelectorAll<HTMLButtonElement>('button')];
      const at = stars.indexOf(now!);
      stars[Math.max(0, Math.min(stars.length - 1, at + (event.key === 'ArrowRight' ? 1 : -1)))]?.focus();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const stops = [...(box.current?.querySelectorAll<HTMLButtonElement>('button[data-stop]') ?? [])];
    const from = now?.closest('.v3-menu-stars')?.querySelector<HTMLButtonElement>('button[data-stop]') ?? now;
    const index = stops.indexOf(from as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? stops.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : stops.length - 1)) % stops.length;
    stops[next]?.focus();
  };

  const button = (item: Item, extra: { checked?: boolean; first?: boolean } = {}) => {
    const radio = extra.checked !== undefined;
    return (
      <button key={item.id} type="button" role={radio ? 'menuitemradio' : 'menuitem'} aria-checked={radio ? extra.checked : undefined}
        className={`v3-menu-item${extra.first ? ' is-first' : ''}`} data-stop="" title={T[item.tip]}
        onClick={() => onAction(item.action)} data-action={item.id}>
        <span className="v3-menu-item-word">
          <Icon name={item.icon} size={16} />
          <span>{item.id === 'edit' && !photo.picked ? T.cmEditAndPick : T[item.word]}</span>
        </span>
        <span className="v3-menu-item-end">
          {extra.checked && <Icon name="tick" size={16} />}
          {showKeys && item.keys && <kbd>{item.keys}</kbd>}
        </span>
      </button>
    );
  };

  const rating = Math.max(0, Math.min(5, Math.round(photo.rating || 0)));
  return (
    <div ref={box} className="v3-choose-menu" role="menu" aria-label={photo.name} style={{ left: place.left, top: place.top }}
      onKeyDown={onKeyDown} data-testid="v3-choose-menu">
      {TOP.map((item, i) => button(item, { first: i === 0 }))}
      {editNext && button(EDIT_NEXT)}
      <div role="group" aria-labelledby="v3-cm-decide" className="v3-menu-group">
        <p className="v3-menu-heading" id="v3-cm-decide" aria-hidden="true">{T.cmDecide}</p>
        {DECIDE.map((item) => button(item, { checked: photo.decision === item.value }))}
      </div>
      <div role="group" aria-labelledby="v3-cm-stars" className="v3-menu-group">
        <p className="v3-menu-heading" id="v3-cm-stars" aria-hidden="true">{T.chStarsHeading}</p>
        <div className="v3-menu-stars" data-testid="v3-choose-menu-stars">
          {[1, 2, 3, 4, 5].map((n) => {
            const removes = n === rating;
            const label = removes ? T.clearStars : say('rateStars', { count: n });
            return (
              <button key={n} type="button" role="menuitemradio" aria-checked={n === rating} aria-label={label}
                title={showKeys ? `${label} (${n})` : label} className="v3-menu-star" data-stop={n === 1 ? '' : undefined}
                data-action={`stars-${n}`} onClick={() => onAction({ type: 'rating', value: starsFor(n, rating) })}>
                <Icon name={n <= rating ? 'starFilled' : 'star'} size={18} />
              </button>
            );
          })}
        </div>
      </div>
      <div className="v3-menu-group">
        {photo.groupSize > 1 && button(BURST)}
        {button(SELECT)}
      </div>
    </div>
  );
}
