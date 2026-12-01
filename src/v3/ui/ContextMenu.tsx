/**
 * A right-click menu (owner's vision board, 1 Dec 2026: "right click should show actions too"). It opens at the pointer,
 * kept inside the window; the arrow keys, Home and End move, Enter or a click picks, Esc or any press elsewhere closes it
 * and gives focus back. Each item shows its key on the right in plain words, even with "Show keys on buttons" off, so a
 * menu teaches the keys. It only ever opens on a mouse's right-click: a long press on a touch screen keeps its own
 * meaning (hold for Before), and every item is also a button or a key elsewhere.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './Icons';
import { lastPointerKind } from './input/pen';

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: IconName;
  /** The key, as people read it ("Z", "Ctrl+Shift+C"). */
  keys?: string;
  disabled?: boolean;
  /** A thin line above this item. */
  lineBefore?: boolean;
  onPick: () => void;
}

export interface ContextMenuAt { x: number; y: number }

/** Open on a mouse's right-click only; returns the point to open at, or null (and leaves the browser's own menu alone). */
export function contextMenuPoint(event: ReactMouseEvent): ContextMenuAt | null {
  if (lastPointerKind() !== 'mouse') return null;
  event.preventDefault();
  return { x: event.clientX, y: event.clientY };
}

export function useContextMenu(): [ContextMenuAt | null, (event: ReactMouseEvent) => void, () => void] {
  const [at, setAt] = useState<ContextMenuAt | null>(null);
  const open = useCallback((event: ReactMouseEvent) => { const point = contextMenuPoint(event); if (point) setAt(point); }, []);
  const close = useCallback(() => setAt(null), []);
  return [at, open, close];
}

export function ContextMenu({ at, items, label, onClose, testId }: {
  at: ContextMenuAt; items: readonly ContextMenuItem[]; label: string; onClose: () => void; testId?: string;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null));
  const [place, setPlace] = useState({ left: at.x, top: at.y });

  // Kept inside the window: measured once drawn, then moved left or up if it would run off.
  useLayoutEffect(() => {
    const box = menu.current?.getBoundingClientRect();
    if (!box) return;
    setPlace({ left: Math.max(8, Math.min(at.x, window.innerWidth - box.width - 8)), top: Math.max(8, Math.min(at.y, window.innerHeight - box.height - 8)) });
  }, [at.x, at.y]);

  useEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const away = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) onClose(); };
    const blur = () => onClose();
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', blur);
    window.addEventListener('resize', blur);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', blur);
      window.removeEventListener('resize', blur);
    };
  }, [onClose]);

  const closeAndReturn = () => { onClose(); opener.current?.focus?.(); };

  return createPortal(
    <div ref={menu} role="menu" aria-label={label} className="v3-context-menu" style={{ left: place.left, top: place.top }} data-testid={testId}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        const all = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
        const now = all.indexOf(document.activeElement as HTMLButtonElement);
        const go = (index: number) => { event.preventDefault(); all[(index + all.length) % all.length]?.focus(); };
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeAndReturn(); }
        else if (event.key === 'ArrowDown') go(now + 1);
        else if (event.key === 'ArrowUp') go(now - 1);
        else if (event.key === 'Home') go(0);
        else if (event.key === 'End') go(all.length - 1);
        else if (event.key === 'Tab') { event.preventDefault(); closeAndReturn(); }
        event.stopPropagation(); // no place key acts while the menu is open
      }}>
      {items.map((item) => (
        <div key={item.id} className="v3-context-menu-group">
          {item.lineBefore && <div role="separator" className="v3-context-menu-line" />}
          <button type="button" role="menuitem" disabled={item.disabled} data-testid={`v3-ctx-${item.id}`}
            onClick={() => { closeAndReturn(); item.onPick(); }}>
            {item.icon ? <Icon name={item.icon} size={16} /> : <span className="v3-context-menu-gap" aria-hidden="true" />}
            <span className="v3-context-menu-label">{item.label}</span>
            {item.keys && <span className="v3-context-menu-keys" aria-hidden="true">{item.keys}</span>}
          </button>
        </div>
      ))}
    </div>,
    // Inside the shell so its theme and tokens apply; above everything, and never left on screen after it closes.
    document.querySelector('.v3-shell') ?? document.body,
  );
}
