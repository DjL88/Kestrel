/**
 * Small shared parts of the P6b More tools: the tool frame ("‹ Tools", the title, Esc goes back one level), a one-line
 * tooltip that also reaches screen readers and keyboard focus, and a slider that drafts while it moves and commits once
 * when it is let go (one Undo step).
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { T } from '../text';
import './tools.css';

/** Props for a one-line tooltip: shown on hover (title) and read on focus (aria-describedby to a hidden line). */
export function useTip(text: string): { props: { title: string; 'aria-describedby': string }; node: ReactNode } {
  const id = useId();
  return { props: { title: text, 'aria-describedby': id }, node: <span id={id} className="v3-sr-only">{text}</span> };
}

/** Header and body of one tool. Esc inside the tool (not in a field that uses it) goes back to the list. */
export function ToolFrame({ title, tip, onBack, children, testId }: { title: string; tip: string; onBack: () => void; children: ReactNode; testId: string }) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    onBack();
  };
  return (
    <section className="v3-tool" data-testid={testId} aria-label={title} onKeyDown={onKeyDown}>
      <header className="v3-tool-head">
        <button ref={back} type="button" className="v3-button v3-small v3-tool-back" onClick={onBack} aria-label={T.toolsBackToToolsLabel} data-testid="v3-tool-back">
          <span aria-hidden="true">‹ </span>{T.toolsBackToTools}
        </button>
        <h3 className="v3-tool-title">{title}</h3>
      </header>
      {tip && <p className="v3-muted v3-tool-tip">{tip}</p>}
      {children}
    </section>
  );
}

/**
 * A slider that sends a draft on every move (GPU preview only, no history) and one commit on release (pointer up,
 * key up or leaving it). Home and End go to the ends (the browser's own), Backspace and double-click go back to `home`.
 */
export function DraftSlider({ label, tip, min, max, step, value, home = 0, format, onDraft, onCommit, disabled, testId }: {
  label: string; tip: string; min: number; max: number; step: number; value: number; home?: number;
  format: (value: number) => string; onDraft: (value: number) => void; onCommit: (value: number) => void; disabled?: boolean; testId?: string;
}) {
  const id = useId();
  const { props: tipProps, node } = useTip(tip);
  const [draft, setDraft] = useState(value);
  const editing = useRef(false);
  const latest = useRef(value);
  latest.current = draft;
  useEffect(() => { if (!editing.current) setDraft(value); }, [value]);
  const move = (next: number) => { editing.current = true; setDraft(next); onDraft(next); };
  const commit = () => {
    if (!editing.current) return;
    editing.current = false;
    if (Math.abs(latest.current - value) > step / 4) onCommit(latest.current);
  };
  const toHome = () => { const next = Math.min(max, Math.max(min, home)); editing.current = true; latest.current = next; setDraft(next); onDraft(next); commit(); };
  return (
    <div className="v3-slider v3-tool-slider">
      <div className="v3-slider-head">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id}>{format(draft)}</output>
      </div>
      <input id={id} type="range" className="inflight-slider" min={min} max={max} step={step} value={draft} disabled={disabled}
        aria-valuetext={format(draft)} data-testid={testId} {...tipProps}
        onChange={(event) => move(Number(event.currentTarget.value))}
        onPointerUp={commit} onKeyUp={commit} onBlur={commit}
        onKeyDown={(event) => { if (event.key === 'Backspace' || event.key === 'Delete') { event.preventDefault(); toHome(); } }}
        onDoubleClick={toHome} />
      {node}
    </div>
  );
}

/** A small number field that commits on Enter or leaving it (one Undo step), for keyboard-only placing. */
export function NumberField({ label, value, min, max, step, onCommit, testId }: {
  label: string; value: number; min: number; max: number; step: number; onCommit: (value: number) => void; testId?: string;
}) {
  const id = useId();
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(String(value)); }, [value]);
  const commit = () => {
    const next = Number(text.replace(',', '.'));
    if (!Number.isFinite(next)) { setText(String(value)); return; }
    const clamped = Math.min(max, Math.max(min, next));
    setText(String(clamped));
    if (Math.abs(clamped - value) > 1e-9) onCommit(clamped);
  };
  return (
    <label className="v3-tool-number" htmlFor={id}>
      <span>{label}</span>
      <input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} value={text} data-testid={testId}
        onFocus={() => { focused.current = true; }}
        onChange={(event) => setText(event.currentTarget.value)}
        onBlur={() => { focused.current = false; commit(); }}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} />
    </label>
  );
}
