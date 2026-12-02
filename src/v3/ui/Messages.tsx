/**
 * Messages that wait (rules in `messages.ts`). They sit beside the photo, bottom left of the stage on a computer, under
 * the top bar on a phone, one at a time besides errors. An error is read out at once, anything else politely. Every
 * message hides by itself after 3 to 5 s (owner, 2 Dec 2026), its clock stopped while the pointer is over the messages or
 * focus is inside them. Each message
 * says what it is in words and an icon (never colour alone). Recent messages lists everything said, newest first.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  EMPTY_MESSAGES, addMessage, dismissMessage, expireMessages, nextExpiry, setPaused, type MessageKind, type MessageState, type ShellMessage,
} from './messageQueue';
import { ShellIcon } from './ShellIcons';
import { T } from './text';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function useMessageQueue() {
  const [state, setState] = useState<MessageState>(EMPTY_MESSAGES);
  const say = useCallback((kind: MessageKind, text: string) => setState((s) => addMessage(s, kind, text, now())), []);
  const dismiss = useCallback((id: number) => setState((s) => dismissMessage(s, id)), []);
  const pause = useCallback((paused: boolean) => setState((s) => setPaused(s, paused, now())), []);

  // One timer for the next message due to go; it is set again whenever the messages change.
  useEffect(() => {
    const wait = nextExpiry(state, now());
    if (wait === null) return undefined;
    const timer = setTimeout(() => setState((s) => expireMessages(s, now())), wait + 20);
    return () => clearTimeout(timer);
  }, [state]);

  return { state, say, dismiss, pause };
}

const KIND_ICON = { error: 'warning', info: 'tick', done: 'tick' } as const;

function MessageCard({ message, onDismiss }: { message: ShellMessage; onDismiss: (id: number) => void }) {
  return (
    <li className={`v3-message is-${message.kind}`} data-testid="v3-message" data-kind={message.kind}>
      <span className="v3-message-icon" aria-hidden="true"><ShellIcon name={KIND_ICON[message.kind]} size={18} /></span>
      <p className="v3-message-text">{message.text}</p>
      <button type="button" className="v3-shell-icon-button is-small" onClick={() => onDismiss(message.id)} aria-label={`${T.dismiss}: ${message.text}`}>
        <ShellIcon name="close" size={16} />
      </button>
    </li>
  );
}

export function MessageStack({ state, onDismiss, onPause }: {
  state: MessageState;
  onDismiss: (id: number) => void;
  onPause: (paused: boolean) => void;
}) {
  const hover = useRef(false);
  const focus = useRef(false);
  const update = () => onPause(hover.current || focus.current);
  const errors = state.showing.filter((m) => m.kind === 'error');
  // One message at a time besides errors: the newest says what just happened, the rest are in Recent messages. A stack
  // of three covered working controls (Choose's stepper, Share's version buttons, the phone sheet).
  const others = state.showing.filter((m) => m.kind !== 'error').slice(-1);
  // The shell knows how tall the messages are (--v3-messages-h), so a panel under them keeps room at its foot and a
  // control reached by Tab scrolls clear of them instead of sitting hidden under a message (WCAG 2.4.11).
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = box.current;
    const shell = el?.closest<HTMLElement>('.v3-shell');
    if (!el || !shell || typeof ResizeObserver !== 'function') return undefined;
    // The browser scrolls a focused control only when it is outside the panel's view, not when it sits in view under a
    // message: so when Tab lands under the messages in a docked panel, or a message arrives over the focused control,
    // scroll it clear (the panel has the room).
    const clearOf = (focused: HTMLElement | null) => {
      const body = focused?.closest?.('.v3-dock-body') as HTMLElement | null;
      if (!focused || !body) return;
      const r = focused.getBoundingClientRect(), m = el.getBoundingClientRect();
      // Scroll the panel itself by the overlap (it keeps that room at its foot), so the control sits just above them.
      if (m.height > 0 && r.bottom > m.top && r.top < m.bottom && r.right > m.left && r.left < m.right) body.scrollTop += r.bottom - m.top + 8;
    };
    const clear = (event: FocusEvent) => clearOf(event.target as HTMLElement | null);
    const seen = new ResizeObserver(() => {
      shell.style.setProperty('--v3-messages-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
      clearOf(document.activeElement as HTMLElement | null);
    });
    seen.observe(el);
    document.addEventListener('focusin', clear);
    return () => { seen.disconnect(); document.removeEventListener('focusin', clear); shell.style.removeProperty('--v3-messages-h'); };
  }, []);
  return (
    <section
      ref={box}
      className="v3-messages"
      aria-label={T.messagesLabel}
      onPointerEnter={() => { hover.current = true; update(); }}
      onPointerLeave={() => { hover.current = false; update(); }}
      onFocus={() => { focus.current = true; update(); }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { focus.current = false; update(); } }}
    >
      {/* The live regions are always in the page, so screen readers hear what is added to them. */}
      {/* The live region wraps the list, so each message stays a list item (axe: listitem). */}
      <div role="alert"><ul className="v3-message-list">{errors.map((m) => <MessageCard key={m.id} message={m} onDismiss={onDismiss} />)}</ul></div>
      <div role="status" aria-live="polite"><ul className="v3-message-list">{others.map((m) => <MessageCard key={m.id} message={m} onDismiss={onDismiss} />)}</ul></div>
    </section>
  );
}

export function RecentMessages({ state }: { state: MessageState }) {
  return (
    <section className="v3-recent" aria-labelledby="v3-recent-title">
      <h3 id="v3-recent-title" className="v3-small-heading">{T.recentMessages}</h3>
      {state.recent.length === 0 ? <p className="v3-muted">{T.noRecentMessages}</p> : (
        <ol className="v3-recent-list">
          {state.recent.map((m) => (
            <li key={m.id} data-kind={m.kind}>
              <ShellIcon name={KIND_ICON[m.kind]} size={16} />
              <span>{m.kind === 'error' ? <strong>{m.text}</strong> : m.text}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
