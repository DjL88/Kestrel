import React from 'react';
import type { Photo } from '../contract';
import { originalCheckText } from '../../../i18n/areas/originalCheck';

/**
 * Quick add (preview): "Checking original" while the whole file is still being checked after it was added, or "Original
 * changed" when the check found another file. Always words with an icon, never colour alone, and nothing moves.
 */
export default function OriginalCheckBadge({ state, className = '' }: { state: Photo['originalCheck']; className?: string }) {
  if (!state) return null;
  const words = originalCheckText;
  const changed = state === 'changed';
  return (
    <span
      data-testid="original-check"
      data-state={state}
      title={changed ? words.changedHint : words.checkingHint}
      className={`inline-flex items-center gap-1 rounded bg-[var(--bg-scrim)] px-1.5 py-0.5 text-[0.5625rem] font-semibold text-white ${className}`}
    >
      <svg aria-hidden="true" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {changed
          ? <><path d="M8 2 15 14H1Z" /><path d="M8 6.5v3.5" /><path d="M8 12h.01" /></>
          : <><path d="M4 2h8M4 14h8" /><path d="M5 2c0 3 6 3 6 6s-6 3-6 6" /><path d="M11 2c0 3-6 3-6 6s6 3 6 6" /></>}
      </svg>
      {changed ? words.changed : words.checking}
      <span className="sr-only">. {changed ? words.changedHint : words.checkingHint}</span>
    </span>
  );
}
