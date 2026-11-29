import React from 'react';
import BrandIcon from '../icons/BrandIcon';
import { shootMomentsText } from '../../../i18n/areas/shootMoments';
import type { CullDoneState } from './useCullDone';

/**
 * "Every photo has a decision": a quiet strip above the filmstrip when the person has decided the last photo to review
 * (preview 'shootMoments'). It is not a dialog: it never takes focus or blocks a key, so the arrow keys and the cull
 * keys carry on as before. The Close button, or Esc while focus is inside it, hides it for this project. It has no
 * animation, no sound and nothing to decide for the person. Finish best stays on the filmstrip, one row below.
 *
 * The announcement lives in its own status line, mounted whenever the preview is on, even while the strip itself is
 * hidden (Canvas only, where a phone does most of its culling). A screen reader reads the words once, without the
 * buttons, at the moment the last decision is made.
 */
export default function CullDoneCard({ state, showCard, onShowFlagged }: {
  state: CullDoneState | null;
  /** False while the strip has no room (Canvas only): the status line still speaks. */
  showCard: boolean;
  onShowFlagged: () => void;
}) {
  const t = shootMomentsText;
  const statusId = React.useId();
  const cardRef = React.useRef<HTMLElement | null>(null);
  const summary = state ? t.counts(state.counts.decided, state.counts.flagged, state.counts.setAside) : '';
  /** Closing the strip must not drop keyboard focus to the top of the page: it goes back to the photo being culled. */
  const close = (then?: () => void) => {
    const hadFocus = Boolean(cardRef.current?.contains(document.activeElement));
    if (hadFocus) focusCurrentPhoto();
    then?.();
    state?.dismiss();
    // After a change of view the photo that had focus may have left the strip: the first photo shown takes it.
    if (hadFocus && then) requestAnimationFrame(() => { if (document.activeElement === document.body) focusCurrentPhoto(); });
  };
  const button = 'inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--border-default)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand-accent)]';
  return (
    <>
      <p id={statusId} role="status" aria-live="polite" className="sr-only" data-testid="cull-done-status">{state ? `${t.title} ${summary}` : ''}</p>
      {state && showCard && (
        <section
          ref={cardRef}
          aria-label={t.region}
          aria-describedby={statusId}
          data-testid="cull-done-card"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
          className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-2 text-xs text-[var(--text-primary)]"
        >
          <BrandIcon name="check" size={14} className="shrink-0 text-[var(--text-secondary)]" />
          <p className="min-w-0 flex-1 leading-relaxed" aria-hidden="true">
            <span className="font-semibold">{t.title}</span> <span data-testid="cull-done-counts">{summary}</span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {state.counts.flagged > 0 && (
              <button type="button" data-testid="cull-done-show-flagged" title={t.showFlaggedHint} className={button}
                onClick={() => close(onShowFlagged)}>
                {t.showFlagged}
              </button>
            )}
            <button type="button" data-testid="cull-done-close" aria-label={t.close} title={t.close} onClick={() => close()}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand-accent)]">
              <BrandIcon name="close" size={12} />
            </button>
          </div>
        </section>
      )}
    </>
  );
}

/**
 * Puts keyboard focus on the photo being culled: the selected photo in the filmstrip or phone grid when it is shown,
 * otherwise the first photo shown. Leaves focus alone when no photo is on screen.
 */
function focusCurrentPhoto() {
  const root = document.querySelector('.inflight-v2') ?? document;
  const options = [...root.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')];
  const option = options.find((item) => item.getAttribute('aria-selected') === 'true') ?? options[0];
  const target = option?.querySelector<HTMLElement>('button:has(img)') ?? option?.querySelector<HTMLElement>('button');
  if (target && target.isConnected) target.focus();
}
