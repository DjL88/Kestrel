/**
 * Edit's "⋯" menu in the top bar (owner, 30 Nov: "Making a copy of an image to edit differently is useful … make it dead
 * easy to grasp"). Arrow keys move, Esc closes and gives focus back,
 * a press outside or Tab closes it.
 */
import { Icon } from './Icons';
import { useEffect, useRef, useState } from 'react';
import { chordLabel } from '../../v2/ui/commands/keymap';
import { isMacPlatform } from './input/commands';
import { T, say } from './text';

export function EditMenu({ onMakeCopy, canCopy, onRemovePhoto }: { onMakeCopy: () => void; canCopy: boolean; onRemovePhoto?: () => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const keys = chordLabel('Mod+Quote', isMacPlatform());
  useEffect(() => {
    if (!open) return undefined;
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const away = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [open]);
  return (
    <span className="v3-edit-menu-wrap">
      <button ref={button} type="button" className="v3-shell-icon-button" aria-label={T.editMenu} title={T.editMenu} aria-haspopup="menu"
        aria-expanded={open} onClick={() => setOpen((now) => !now)} data-testid="v3-edit-menu">
        <Icon name="more" size={18} />
      </button>
      {open && (
        <div ref={menu} role="menu" className="v3-edit-menu" aria-label={T.editMenu} data-testid="v3-edit-menu-list"
          onKeyDown={(event) => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); button.current?.focus(); }
            if (event.key === 'Tab') setOpen(false);
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            const rows = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
            if (!rows.length) return;
            event.preventDefault();
            event.stopPropagation();
            const index = rows.indexOf(document.activeElement as HTMLButtonElement);
            rows[(index + rows.length + (event.key === 'ArrowDown' ? 1 : -1)) % rows.length].focus();
          }}>
          <button type="button" role="menuitem" disabled={!canCopy} title={say('copyMakeTip', { keys })} data-testid="v3-make-copy"
            onClick={() => { setOpen(false); onMakeCopy(); }}>
            <Icon name="copy" size={15} /><span>{T.copyMake}</span><kbd>{keys}</kbd>
          </button>
          {onRemovePhoto && (
            <button type="button" role="menuitem" onClick={() => { setOpen(false); button.current?.focus(); onRemovePhoto(); }} data-testid="v3-remove-photo">
              <Icon name="minus" size={15} /><span>{T.removePhotoFromShoot}</span>
            </button>
          )}
        </div>
      )}
    </span>
  );
}
