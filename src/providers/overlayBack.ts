import { OverlayBack, historyEntriesFor } from '../core/overlayBack';
import { isMobileShell } from './desktopShell';

/**
 * Phone and tablet app: the system Back button (Android's Back, which pops the web view's history) closes the open dialog,
 * then goes back a place (V3: Share → Edit → Choose → Add), and only then leaves the app. Without a history entry to pop,
 * Android's web view closes the whole app on Back, even with a sheet open or a photo being edited.
 *
 * Two kinds of dialog are kept in step:
 *  - an element with `role="dialog"` (V2) is sent an Escape and closes itself the way it always does (a dialog that must
 *    not close yet, such as one that is saving, can still refuse);
 *  - an open native `<dialog>` (V3's sheets) is sent a `cancel` event, as the platform's own Escape does: its handler can
 *    close it or refuse (by preventing the default), and a dialog with no handler of its own is closed.
 * A dialog opted out with `data-back-managed` keeps its own history entry (see useBackToClose).
 *
 * The place: `setPlaceBack` names what Back does when no dialog is open (V3's App passes the same Back as its top bar's);
 * while it is set, one more history entry is kept for it. Does nothing outside the phone and tablet app.
 */
const OPEN_DIALOGS = '[role="dialog"]:not([data-back-managed]), dialog[open]:not([data-back-managed])';

const visibleDialogs = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>(OPEN_DIALOGS)).filter((element) => element.getClientRects().length > 0);

/** Ask a dialog to close, the way the platform's Escape would. */
function askToClose(dialog: HTMLElement): void {
  if (typeof HTMLDialogElement !== 'undefined' && dialog instanceof HTMLDialogElement) {
    // A dispatched `cancel` has no default action of its own, so the close is done here unless a handler refused it.
    if (dialog.dispatchEvent(new Event('cancel', { cancelable: true })) && dialog.open) dialog.close();
    return;
  }
  dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
}

let placeBack: (() => void) | null = null;
let resync: (() => void) | null = null;

/**
 * What Back does when no dialog is open: `null` where there is nowhere to go back to (Add), so Back leaves the app.
 * Call again whenever that changes (each change of place).
 */
export function setPlaceBack(back: (() => void) | null): void {
  placeBack = back;
  resync?.();
}

export function installOverlayBack(): void {
  if (typeof window === 'undefined' || !isMobileShell()) return;
  const overlays = new OverlayBack<HTMLElement>();
  // A popstate can land more than one entry back. Read the actual depth of the current entry
  // rather than assuming every navigation removed exactly one.
  const heldEntries = () => Number(history.state?.kestrelOverlayDepth ?? 0);
  // history.go(-n) raises one popstate, which is ours and not a Back press.
  let dropping = false;

  const sync = () => {
    overlays.sync(visibleDialogs());
    if (dropping) return; // Do not change the stack again until the pending traversal lands.
    const held = heldEntries();
    const { push, pop } = historyEntriesFor(held, overlays.depth + (placeBack ? 1 : 0));
    for (let i = 1; i <= push; i++) history.pushState({ kestrelOverlayDepth: held + i }, '');
    if (pop > 0) { dropping = true; history.go(-pop); }
  };
  resync = sync;

  let queued = false;
  const later = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; sync(); });
  };
  new MutationObserver(later).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class', 'open'] });

  window.addEventListener('popstate', () => {
    if (dropping) {
      dropping = false;
      sync();
      return;
    }
    // A dialog that opened since the last frame counts before Back is decided, so Back closes it rather than the place.
    overlays.sync(visibleDialogs());
    const dialog = overlays.back();
    if (dialog) askToClose(dialog);
    else placeBack?.();
    // Whatever happened (closed, refused, moved to another place, or stayed), the entries are put right at once: a Back
    // pressed again before the next frame must still find one (CI caught a second Back leaving the app in that gap).
    sync();
    // And again once the page has drawn what Back changed (a sheet gone, the picks grid open, another place).
    later();
  });
  sync();
}
