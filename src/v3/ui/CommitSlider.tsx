/**
 * A labelled slider that shows its value while it moves and tells the engine only when the person lets go (pointer up,
 * key up, or leaving the slider), so each change is one Undo step and the preview is not re-rendered on every pixel.
 */
import { useEffect, useId, useRef, useState } from 'react';

export function CommitSlider({ label, min, max, step, value, format, onCommit, disabled }: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (value: number) => string;
  onCommit: (value: number) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setDraft(value); }, [value]);

  const commit = () => {
    if (!editing.current) return;
    editing.current = false;
    if (Math.abs(draft - value) > step / 4) onCommit(draft);
  };

  return (
    <div className="v3-slider">
      <div className="v3-slider-head">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id}>{format(draft)}</output>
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
        aria-valuetext={format(draft)}
        onChange={(event) => { editing.current = true; setDraft(Number(event.currentTarget.value)); }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        onDoubleClick={() => { editing.current = true; setDraft(Math.min(max, Math.max(min, 0))); }}
      />
    </div>
  );
}
