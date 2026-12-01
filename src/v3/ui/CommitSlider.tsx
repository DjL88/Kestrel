/**
 * A labelled slider that shows its value while it moves and tells the engine only when the person lets go (pointer up,
 * key up, or leaving the slider), so each change is one Undo step and the exact picture is not re-rendered on every
 * pixel. While it moves, `onDraft` gets every value for the GPU preview (no history, no engine call).
 *
 * Keys follow the standard pattern: arrows step, Shift+arrow and Page Up/Down step ten, Home is the minimum and End the
 * maximum. Backspace (or Delete), a double-click and a dial press have one meaning only: back to Auto's value
 * (`autoValue`, 0 when Auto did not touch it). The value can be typed: click it. Calm readouts say it in words.
 * A dial or controller turns the slider in use (input/sliderDial.ts): it reads `data-auto-value` for a press.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { sliderKeyValue } from './adjustLogic';
import { T, say } from './text';

export interface CommitSliderProps {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (value: number) => string;
  onCommit: (value: number) => void;
  disabled?: boolean;
  /** Every value while it moves (the GPU draft). */
  onDraft?: (value: number) => void;
  /** The first move of a drag or key press (the engine holds background work while a slider is held). */
  onStart?: () => void;
  /** Called once a move ends, committed or not (the draft can end). */
  onEnd?: () => void;
  /** Auto's value: where Backspace, double-click and a dial press go. Default 0. */
  autoValue?: number;
  /** A one-line tooltip: on hover, and read on keyboard focus. */
  hint?: string;
  /** Calm readouts: the value in words instead of a number. */
  words?: (value: number) => string;
  /** Words at each end, shown under the track (the phone's one wide slider). */
  ends?: readonly [string, string];
  /** The value can be typed (click it). */
  typeable?: boolean;
  testId?: string;
  className?: string;
}

export function CommitSlider({
  label, min, max, step, value, format, onCommit, disabled, onDraft, onStart, onEnd, autoValue = 0, hint, words, ends,
  typeable = false, testId, className,
}: CommitSliderProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const [draft, setDraft] = useState(value);
  const [typing, setTyping] = useState<string | null>(null);
  const editing = useRef(false);
  const latest = useRef(draft);
  latest.current = draft;
  useEffect(() => { if (!editing.current) setDraft(value); }, [value]);

  const move = (next: number) => {
    if (!editing.current) { editing.current = true; onStart?.(); }
    setDraft(next);
    latest.current = next;
    onDraft?.(next);
  };
  const commit = () => {
    if (!editing.current) return;
    editing.current = false;
    const now = latest.current;
    if (Math.abs(now - value) > step / 4) onCommit(now); else onEnd?.();
  };
  const commitNow = (next: number) => { move(next); commit(); };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const next = sliderKeyValue(event.key, event.shiftKey, latest.current, { min, max, step }, autoValue);
    if (next === null) return;
    event.preventDefault();
    move(next);
  };

  const shown = words ? words(draft) : format(draft);
  const atAuto = Math.abs(draft - autoValue) < step / 4;
  return (
    <div className={`v3-slider${className ? ` ${className}` : ''}`} data-testid={testId} data-changed={atAuto ? 'no' : 'yes'}>
      <div className="v3-slider-head">
        <label htmlFor={id} title={hint}>{label}</label>
        {typing !== null ? (
          <input type="number" className="v3-slider-type" autoFocus min={min} max={max} step={step} value={typing}
            aria-label={say('adjTypeValue', { name: label })} data-testid={testId ? `${testId}-type` : undefined}
            onChange={(event) => setTyping(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                const typed = Number(typing.replace(',', '.'));
                setTyping(null);
                if (Number.isFinite(typed)) commitNow(Math.min(max, Math.max(min, typed)));
              } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setTyping(null); }
            }}
            onBlur={() => setTyping(null)} />
        ) : typeable && !disabled && !words ? (
          <button type="button" className="v3-slider-value" onClick={() => setTyping(String(draft))} title={say('adjTypeValue', { name: label })}
            aria-label={`${say('adjTypeValue', { name: label })}: ${shown}`}>
            <output htmlFor={id}>{shown}</output>
          </button>
        ) : (
          <output htmlFor={id}>{shown}</output>
        )}
      </div>
      <input
        id={id}
        type="range"
        className="inflight-slider"
        min={min}
        max={max}
        step={step}
        value={draft}
        disabled={disabled}
        title={hint}
        data-auto-value={autoValue}
        aria-valuetext={shown}
        aria-describedby={hint ? hintId : undefined}
        onChange={(event) => move(Number(event.currentTarget.value))}
        onKeyDown={onKeyDown}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        onDoubleClick={() => commitNow(Math.min(max, Math.max(min, autoValue)))}
      />
      {ends && (
        <div className="v3-slider-ends" aria-hidden="true"><span>{ends[0]}</span><span>{ends[1]}</span></div>
      )}
      {hint && <span id={hintId} className="v3-sr-only">{hint} {T.adjSliderKeys}</span>}
    </div>
  );
}
