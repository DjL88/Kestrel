/**
 * Moving between places with a short slide of the stage (design.css): forwards along Add → Choose → Edit → Share slides
 * left, back slides right; the rail, top bar and Jobs stay still. Uses the browser's view transitions where there are
 * any, and simply changes place where there are none, under Calm motion, or when the system asks for reduced motion.
 */
import { flushSync } from 'react-dom';
import type { Place } from './placeKeys';

const ORDER: readonly Place[] = ['add', 'choose', 'edit', 'share'];

/** Which way a move goes, for the slide's direction. */
export function direction(from: Place, to: Place): 'forward' | 'back' {
  return ORDER.indexOf(to) < ORDER.indexOf(from) ? 'back' : 'forward';
}

type WithTransitions = Document & { startViewTransition?: (update: () => void) => { finished: Promise<void> } };

export function movePlace(from: Place, to: Place, apply: () => void, calm: boolean): void {
  const doc = typeof document === 'undefined' ? null : (document as WithTransitions);
  const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!doc || calm || reduced || from === to || typeof doc.startViewTransition !== 'function') { apply(); return; }
  const root = doc.documentElement;
  root.dataset.v3Going = direction(from, to);
  try {
    const transition = doc.startViewTransition(() => { flushSync(apply); });
    void transition.finished.catch(() => undefined).finally(() => { delete root.dataset.v3Going; });
  } catch {
    delete root.dataset.v3Going;
    apply();
  }
}
