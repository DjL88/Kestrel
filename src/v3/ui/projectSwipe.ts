/**
 * A project card swiped left on a touch screen shows Remove (owner, 2 Dec: "Just Remove"). The rules are pure so they
 * can be tested: a swipe only starts when the finger moves clearly sideways (so the page's own scrolling up and down is
 * never taken), the card follows the finger up to the Remove button's width, and on release it stays open past half of
 * that, else it goes back. Keyboard and screen-reader users reach the same Remove through the card's ⋯ menu.
 */

/** How far the card slides to show Remove, in CSS pixels. */
export const SWIPE_REVEAL = 112;
/** Movement before the gesture is decided, in CSS pixels. */
const DECIDE_AT = 10;

/** Sideways, up and down, or not yet clear (pure, tested). */
export function swipeIntent(dx: number, dy: number): 'sideways' | 'scroll' | null {
  if (Math.hypot(dx, dy) < DECIDE_AT) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.5 ? 'sideways' : 'scroll';
}

/** Where the card sits while the finger moves: from 0 (closed) to -SWIPE_REVEAL (Remove shown), never further. */
export function swipeOffset(startOffset: number, dx: number): number {
  return Math.max(-SWIPE_REVEAL, Math.min(0, startOffset + dx));
}

/** On release: open when slid past half of Remove's width. */
export function swipeSettles(offset: number): boolean {
  return offset <= -SWIPE_REVEAL / 2;
}
