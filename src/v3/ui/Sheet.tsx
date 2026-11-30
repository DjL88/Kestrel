/**
 * A side sheet (a full-height sheet on a phone) for Keys, Settings and Receipts. It is a modal <dialog>: the rest of the
 * page cannot be reached while it is open, Tab and Shift+Tab stay inside it, Esc closes it, and focus goes back to the
 * control that opened it. No slide or fade: it simply appears (calm motion).
 */
import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ShellIcon } from './ShellIcons';
import { T } from './text';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Sheet({ open, title, onClose, children, testId, wide = false }: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
  wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const headingId = useId();
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  // Closed by the parent (open turned false) needs no onClose; closed by Esc, the button or the backdrop does.
  const isOpen = useRef(open);
  isOpen.current = open;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return undefined;
    if (open && !element.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (typeof element.showModal === 'function') element.showModal(); else element.setAttribute('open', '');
      element.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    if (!open && element.open) {
      element.close();
    }
    return undefined;
  }, [open]);

  // Focus goes back where it came from, whichever way the sheet closed.
  useEffect(() => {
    const element = dialog.current;
    if (!element) return undefined;
    const closed = () => {
      const back = opener.current;
      opener.current = null;
      if (back && back.isConnected) back.focus();
      if (isOpen.current) latestClose.current();
    };
    const cancel = (event: Event) => { event.preventDefault(); element.close(); };
    element.addEventListener('close', closed);
    element.addEventListener('cancel', cancel);
    return () => {
      element.removeEventListener('close', closed);
      element.removeEventListener('cancel', cancel);
    };
  }, []);

  const trap = (event: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Tab') return;
    const items = [...(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((item) => item.offsetParent !== null || item === document.activeElement);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  return (
    <dialog
      ref={dialog}
      className={`v3-sheet${wide ? ' is-wide' : ''}`}
      aria-labelledby={headingId}
      data-testid={testId}
      onKeyDown={trap}
      onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}
    >
      <div className="v3-sheet-inner">
        <header className="v3-sheet-head">
          <h2 id={headingId}>{title}</h2>
          <button type="button" className="v3-shell-icon-button" onClick={() => dialog.current?.close()} aria-label={T.close} data-autofocus>
            <ShellIcon name="close" />
          </button>
        </header>
        <div className="v3-sheet-body">{open ? children : null}</div>
      </div>
    </dialog>
  );
}
