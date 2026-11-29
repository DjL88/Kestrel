import React from 'react';
import type { Photo } from '../contract';
import { originalCheckText } from '../../../i18n/areas/originalCheck';

type CheckState = NonNullable<Photo['originalCheck']>;

/** The short words for a tile's original check, for a tile whose own label is read out instead of its contents. */
export function originalCheckWords(state: Photo['originalCheck']): string | null {
  const words = originalCheckText;
  if (!state) return null;
  return state === 'changed' ? words.changed : state === 'unchecked' ? words.unchecked : words.checking;
}

const HINT: Record<CheckState, () => string> = {
  checking: () => originalCheckText.checkingHint,
  changed: () => originalCheckText.changedHint,
  unchecked: () => originalCheckText.uncheckedHint,
};

/**
 * Quick add (preview): "Checking original" while the whole file is still to be checked after it was added, "Original
 * changed" when the check found another file, and "Not checked yet" when a check could not read it or was stopped.
 * Always words with an icon, never colour alone, and nothing moves. `announced`: the tile's own label already says it.
 */
export default function OriginalCheckBadge({ state, className = '', announced = false }: { state: Photo['originalCheck']; className?: string; announced?: boolean }) {
  if (!state) return null;
  const hint = HINT[state]();
  return (
    <span
      data-testid="original-check"
      data-state={state}
      title={hint}
      aria-hidden={announced ? true : undefined}
      className={`inline-flex items-center gap-1 rounded bg-[var(--bg-scrim)] px-1.5 py-0.5 text-[0.5625rem] font-semibold text-white ${className}`}
    >
      <svg aria-hidden="true" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {state === 'changed'
          ? <><path d="M8 2 15 14H1Z" /><path d="M8 6.5v3.5" /><path d="M8 12h.01" /></>
          : state === 'unchecked'
            ? <><circle cx="8" cy="8" r="6" /><path d="M6.2 6.2a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4" /><path d="M8 11.8h.01" /></>
            : <><path d="M4 2h8M4 14h8" /><path d="M5 2c0 3 6 3 6 6s-6 3-6 6" /><path d="M11 2c0 3-6 3-6 6s6 3 6 6" /></>}
      </svg>
      {originalCheckWords(state)}
      <span className="sr-only">. {hint}</span>
    </span>
  );
}
