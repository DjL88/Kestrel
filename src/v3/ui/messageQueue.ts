/**
 * Messages that wait (neurodivergent review): pure rules, tested without a browser.
 * - Every message hides by itself after 3 to 5 seconds (owner, 2 Dec 2026): 3 s for a few words, up to 5 s for a long
 *   sentence, and an error gets the full 5 s. Its clock stops while the pointer is over the messages or focus is
 *   inside them, and the close button still dismisses it at once.
 * - Every message also goes into Recent messages (newest first), so one that has gone can be read again.
 * - The same words twice in a row within 2 seconds are one message, so a repeated event never stacks up.
 */
export type MessageKind = 'error' | 'info' | 'done';

export interface ShellMessage {
  id: number;
  kind: MessageKind;
  text: string;
  /** When it was added (ms). */
  at: number;
  /** How long it stays when nobody is reading it (3 to 5 s). */
  duration: number;
  /** Time already counted before the last pause. */
  elapsed: number;
  /** When its clock last started; null while paused. */
  runningSince: number | null;
}

export interface MessageState {
  showing: ShellMessage[];
  recent: ShellMessage[];
  paused: boolean;
  nextId: number;
}

export const MIN_MESSAGE_MS = 3000;
export const MAX_MESSAGE_MS = 5000;
export const MS_PER_CHARACTER = 50;
export const MAX_SHOWING = 3;
export const MAX_RECENT = 20;
export const REPEAT_WINDOW_MS = 2000;

export const EMPTY_MESSAGES: MessageState = { showing: [], recent: [], paused: false, nextId: 1 };

/**
 * 3 s at least and 5 s at most: a long sentence gets more of that time (about 50 ms a character), and an error the
 * whole 5 s. Nothing stays over the work for longer; every message is still in Recent messages (Jobs).
 */
export function messageDuration(kind: MessageKind, text: string): number {
  if (kind === 'error') return MAX_MESSAGE_MS;
  return Math.min(MAX_MESSAGE_MS, Math.max(MIN_MESSAGE_MS, text.length * MS_PER_CHARACTER));
}

export function addMessage(state: MessageState, kind: MessageKind, text: string, now: number): MessageState {
  const words = text.trim();
  if (!words) return state;
  const last = state.recent[0];
  if (last && last.text === words && last.kind === kind && now - last.at < REPEAT_WINDOW_MS && state.showing.some((m) => m.id === last.id)) return state;
  const message: ShellMessage = {
    id: state.nextId, kind, text: words, at: now, duration: messageDuration(kind, words), elapsed: 0,
    runningSince: state.paused ? null : now,
  };
  // Errors are never pushed off by newer messages; the oldest non-error goes first when there are too many.
  let showing = [...state.showing, message];
  while (showing.length > MAX_SHOWING) {
    const drop = showing.findIndex((m) => m.kind !== 'error');
    if (drop < 0) break;
    showing = showing.filter((_, index) => index !== drop);
  }
  return { ...state, showing, recent: [message, ...state.recent].slice(0, MAX_RECENT), nextId: state.nextId + 1 };
}

export function dismissMessage(state: MessageState, id: number): MessageState {
  return { ...state, showing: state.showing.filter((m) => m.id !== id) };
}

/** Time a message has been readable for, not counting pauses. */
export function shownFor(message: ShellMessage, now: number): number {
  return message.elapsed + (message.runningSince === null ? 0 : Math.max(0, now - message.runningSince));
}

/** Pause (pointer over or focus inside) or carry on. Every clock stops or starts together. */
export function setPaused(state: MessageState, paused: boolean, now: number): MessageState {
  if (state.paused === paused) return state;
  const showing = state.showing.map((m) => (paused
    ? { ...m, elapsed: shownFor(m, now), runningSince: null }
    : { ...m, runningSince: now }));
  return { ...state, paused, showing };
}

/** Removes the messages whose time is up. Nothing goes while paused. */
export function expireMessages(state: MessageState, now: number): MessageState {
  if (state.paused) return state;
  const showing = state.showing.filter((m) => shownFor(m, now) < m.duration);
  return showing.length === state.showing.length ? state : { ...state, showing };
}

/** When the next message is due to go (ms from now), or null if none will go by itself. */
export function nextExpiry(state: MessageState, now: number): number | null {
  if (state.paused) return null;
  let soonest: number | null = null;
  for (const m of state.showing) {
    if (!Number.isFinite(m.duration)) continue;
    const left = Math.max(0, m.duration - shownFor(m, now));
    soonest = soonest === null ? left : Math.min(soonest, left);
  }
  return soonest;
}
