import React from 'react';
import type { Photo } from '../contract';
import { STRINGS } from '../strings';
import { phoneCullText as T } from '../../../i18n/areas/phoneCull';
import BrandIcon from '../icons/BrandIcon';

interface Props {
  photo: Photo;
  onToggleFlag: (photoIds: string[]) => void;
  /** Set aside ('reject'), or put back to review ('unreviewed'). */
  onSetDecision: (photoIds: string[], decision: 'reject' | 'unreviewed') => void;
  onSetRating: (photoIds: string[], rating: number) => void;
  onClose: () => void;
}

/**
 * The phone grid's press-and-hold menu for one photo: Flag, Set aside (or Put back) and Stars, each with a visible label,
 * so culling on a phone needs no trip into the editor or Info. A sheet at the bottom of the screen, within thumb reach.
 * Arrow keys move between items, Escape or Close shuts it, and focus goes back to the photo it was opened from.
 */
export default function PhoneTileMenu({ photo, onToggleFlag, onSetDecision, onSetRating, onClose }: Props) {
  const sheet = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sheet.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
    return () => { opener?.focus(); };
  }, []);
  const flagged = photo.decision === 'keep';
  const setAside = photo.decision === 'reject';
  const act = (run: () => void) => () => { run(); onClose(); };
  const item = 'flex min-h-12 w-full items-center gap-3 rounded-[var(--radius-sm)] px-3 text-left text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--brand-accent)]';

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Tab'].includes(event.key)) return;
    const items = [...(sheet.current?.querySelectorAll<HTMLElement>('[role^="menuitem"], [data-sheet-close]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Tab') {
      // Keep focus inside the sheet while it is open.
      event.preventDefault();
      items[(at + (event.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
      return;
    }
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : at + (event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1);
    items[(next + items.length) % items.length]?.focus();
  };

  return (
    <div className="fixed inset-0 z-[95] flex items-end bg-black/40" data-testid="phone-tile-menu-backdrop"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={sheet} role="menu" aria-label={T.title(photo.filename)} data-testid="phone-tile-menu" onKeyDown={onKeyDown}
        className="w-full space-y-1 rounded-t-xl bg-[var(--bg-surface-raised)] p-3"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))' }}>
        <p className="truncate px-1 pb-1 text-xs text-[var(--text-secondary)]" aria-hidden="true">{photo.filename}</p>
        <button type="button" role="menuitemcheckbox" aria-checked={flagged} className={item} data-testid="phone-tile-flag"
          onClick={act(() => onToggleFlag([photo.id]))}>
          <BrandIcon name={flagged ? 'flag' : 'flag-off'} size={16} />
          <span>{flagged ? STRINGS.pairCompare.unflag : STRINGS.pairCompare.flag}</span>
        </button>
        <button type="button" role="menuitem" className={item} data-testid="phone-tile-set-aside"
          onClick={act(() => onSetDecision([photo.id], setAside ? 'unreviewed' : 'reject'))}>
          <BrandIcon name={setAside ? 'undo' : 'archive'} size={16} />
          <span>{setAside ? STRINGS.pairCompare.putBack : STRINGS.pairCompare.setAside}</span>
        </button>
        <div role="group" aria-label={T.stars} className="pt-1">
          <p className="px-1 pb-1 text-xs font-semibold text-[var(--text-secondary)]" aria-hidden="true">{T.stars}</p>
          <div className="grid grid-cols-6 gap-1">
            {[0, 1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="menuitemradio" aria-checked={photo.rating === n}
                aria-label={n === 0 ? T.noStars : STRINGS.panelWords.rateStars(n)} data-testid={`phone-tile-stars-${n}`}
                onClick={act(() => onSetRating([photo.id], n))}
                className={`flex min-h-12 flex-col items-center justify-center rounded-[var(--radius-sm)] border text-xs font-semibold tabular-nums focus-visible:outline-2 focus-visible:outline-[var(--brand-accent)] ${photo.rating === n
                  ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)] text-[var(--text-primary)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'}`}>
                <BrandIcon name={n === 0 ? 'star-empty' : 'star-filled'} size={14} />
                <span>{n === 0 ? '–' : n}</span>
              </button>
            ))}
          </div>
        </div>
        <button type="button" data-sheet-close onClick={onClose} data-testid="phone-tile-menu-close"
          className="mt-1 flex min-h-11 w-full items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-subtle)] text-sm font-medium text-[var(--text-primary)]">
          {T.close}
        </button>
      </div>
    </div>
  );
}
