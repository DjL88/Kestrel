/**
 * Choose's photo menu: right-click a photo, long-press it on touch, or press the menu key (Shift+F10) on the selected
 * one. "Edit" comes first (owner, 30 Nov: "If I click on an image in Choose, I want to be able jump that straight to
 * edit"). A plain list of buttons: arrow keys move, Esc closes and gives focus back to the grid. Never decides on its own.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { V3Photo } from '../contract';
import { Icon, type IconName } from './Icons';
import { T, type TextKey } from './text';

export type ChooseMenuAction =
  | { type: 'edit' } | { type: 'large' } | { type: 'select' }
  | { type: 'decision'; value: 'keep' | 'reject' };

const ITEMS: readonly { id: string; action: ChooseMenuAction; word: TextKey; tip: TextKey; icon: IconName; keys?: string }[] = [
  { id: 'edit', action: { type: 'edit' }, word: 'cmEdit', tip: 'cmTipEdit', icon: 'edit', keys: 'Enter' },
  { id: 'large', action: { type: 'large' }, word: 'cmLarge', tip: 'cmTipLarge', icon: 'choose', keys: 'Space' },
  { id: 'keep', action: { type: 'decision', value: 'keep' }, word: 'chKeep', tip: 'chTipKeep', icon: 'keep', keys: 'P' },
  { id: 'setAside', action: { type: 'decision', value: 'reject' }, word: 'chSetAside', tip: 'chTipSetAside', icon: 'reject', keys: 'X' },
  { id: 'select', action: { type: 'select' }, word: 'cmSelect', tip: 'cmTipSelect', icon: 'tick' },
];

/** Keep a menu of this size inside the window (pure, tested). */
export function menuPosition(at: { x: number; y: number }, size: { width: number; height: number }, view: { width: number; height: number }) {
  const margin = 8;
  return {
    left: Math.max(margin, Math.min(at.x, view.width - size.width - margin)),
    top: Math.max(margin, Math.min(at.y, view.height - size.height - margin)),
  };
}

export function ChooseMenu({ photo, at, showKeys, onAction, onClose }: {
  photo: V3Photo;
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
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const items = [...(box.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const now = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (now + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
    items[next]?.focus();
  };

  return (
    <div ref={box} className="v3-choose-menu" role="menu" aria-label={photo.name} style={{ left: place.left, top: place.top }}
      onKeyDown={onKeyDown} data-testid="v3-choose-menu">
      {ITEMS.map((item) => (
        <button key={item.id} type="button" role="menuitem" className={`v3-menu-item${item.id === 'edit' ? ' is-first' : ''}`}
          title={T[item.tip]} onClick={() => onAction(item.action)} data-action={item.id}>
          <span className="v3-menu-item-word"><Icon name={item.icon} size={16} /><span>{item.id === 'edit' && !photo.picked ? T.cmEditAndPick : T[item.word]}</span></span>
          {showKeys && item.keys && <kbd>{item.keys}</kbd>}
        </button>
      ))}
    </div>
  );
}
