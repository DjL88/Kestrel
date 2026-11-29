import React from 'react';
import BrandIcon from '../icons/BrandIcon';
import FinishBestButton, { type FinishBestEntry } from './FinishBestButton';
import { shootMomentsText } from '../../../i18n/areas/shootMoments';
import type { CullDoneState } from './useCullDone';

/**
 * "Every photo has a decision": a quiet strip above the filmstrip when the person has decided the last photo to review
 * (preview 'shootMoments'). It is not a dialog: it never takes focus or blocks a key, so the arrow keys and the cull
 * keys carry on as before. The Close button, or Esc while focus is inside it, hides it for this project. It has no
 * animation, no sound and nothing to decide for the person.
 *
 * The announcement lives in its own status line, kept mounted while the preview is on, so a screen reader reads the
 * words once without the buttons, and reads them even though the card appears with its text already in place.
 */
export default function CullDoneCard({ state, onShowFlagged, finishBest }: {
  state: CullDoneState | null;
  onShowFlagged: () => void;
  finishBest?: FinishBestEntry;
}) {
  const t = shootMomentsText;
  const statusId = React.useId();
  const summary = state ? t.counts(state.counts.decided, state.counts.flagged, state.counts.setAside) : '';
  const button = 'inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--border-default)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand-accent)]';
  return (
    <>
      <p id={statusId} role="status" aria-live="polite" className="sr-only" data-testid="cull-done-status">{state ? `${t.title} ${summary}` : ''}</p>
      {state && (
        <section
          aria-label={t.region}
          aria-describedby={statusId}
          data-testid="cull-done-card"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            state.dismiss();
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
                onClick={() => { onShowFlagged(); state.dismiss(); }}>
                {t.showFlagged}
              </button>
            )}
            {finishBest && state.counts.flagged > 0 && <FinishBestButton entry={finishBest} compact />}
            <button type="button" data-testid="cull-done-close" aria-label={t.close} title={t.close} onClick={state.dismiss}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand-accent)]">
              <BrandIcon name="close" size={12} />
            </button>
          </div>
        </section>
      )}
    </>
  );
}
