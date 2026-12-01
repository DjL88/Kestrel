/**
 * A side sheet (a full-height sheet on a phone) for Keys, Settings and Receipts. It is a modal <dialog>: the rest of the
 * page cannot be reached while it is open, Tab and Shift+Tab stay inside it, Esc closes it, and focus goes back to the
 * control that opened it. No slide or fade: it simply appears (calm motion).
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ShellIcon } from './ShellIcons';
import { T } from './text';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Sheet({ open, title, onClose, children, testId, wide = false, page = false, back = null }: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
  wide?: boolean;
  /** A full page rather than a side sheet (Settings): the whole window, its body laid out by the children. */
  page?: boolean;
  /** A ‹ button before the title (a phone's Settings tab goes back to the list). */
  back?: { label: string; onBack: () => void } | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const headingId = useId();
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  // Closed by the parent (open turned false) needs no onClose; closed by Esc, the button or the backdrop does.
  const isOpen = useRef(open);
  isOpen.current = open;
  // Counts closes of the <dialog> itself (Esc, the button, the backdrop). If the sheet is asked to open again before
  // the parent has re-rendered with open = false (Esc then ? straight away), `open` never changes, so the effect below
  // also runs on each close and opens the dialog again when it should be open. Without it the sheet stayed shut.
  const [closes, setCloses] = useState(0);
  // Esc, the close button and the backdrop tell the parent at once, before the dialog's own close event (which comes a
  // task later, after the browser has already hidden it and given focus back). A ? pressed in that gap opens it again.
  const told = useRef(false);
  const closeNow = useRef(() => {
    const element = dialog.current;
    if (!element?.open) return;
    if (isOpen.current) { told.current = true; latestClose.current(); }
    element.close();
  });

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
  }, [open, closes]);

  // Focus goes back where it came from, whichever way the sheet closed.
  useEffect(() => {
    const element = dialog.current;
    if (!element) return undefined;
    const closed = () => {
      const back = opener.current;
      opener.current = null;
      if (back && back.isConnected) back.focus();
      setCloses((count) => count + 1);
      // Told already (closeNow): telling again here could undo an open asked for in between.
      if (told.current) { told.current = false; return; }
      if (isOpen.current) latestClose.current();
    };
    const cancel = (event: Event) => { event.preventDefault(); closeNow.current(); };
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
      className={`v3-sheet${wide ? ' is-wide' : ''}${page ? ' is-page' : ''}`}
      aria-labelledby={headingId}
      data-testid={testId}
      onKeyDown={trap}
      onClick={(event) => { if (event.target === dialog.current) closeNow.current(); }}
    >
      <div className="v3-sheet-inner">
        <header className="v3-sheet-head">
          {back && (
            <button type="button" className="v3-shell-icon-button v3-sheet-back" onClick={back.onBack} aria-label={back.label} title={back.label} data-testid="v3-sheet-back">
              <ShellIcon name="back" />
            </button>
          )}
          <h2 id={headingId}>{title}</h2>
          <button type="button" className="v3-shell-icon-button" onClick={() => closeNow.current()} aria-label={T.close} data-autofocus>
            <ShellIcon name="close" />
          </button>
        </header>
        <div className="v3-sheet-body" tabIndex={page ? -1 : 0}>{open ? children : null}</div>
      </div>
    </dialog>
  );
}
