import { useRef, type KeyboardEvent } from 'react';

interface Segment<V> {
  value: V;
  label: string;
  title?: string;
  testId?: string;
}

/** A labelled single-selection group with one Tab stop, even when no preset matches a custom value. */
export function SegmentedRadio<V extends string>({ label, value, options, onChange, stacked = false }: {
  label: string;
  value: V | null;
  options: readonly Segment<V>[];
  onChange: (value: V) => void;
  stacked?: boolean;
}) {
  const buttons = useRef(new Map<V, HTMLButtonElement>());
  const entry = options.some((option) => option.value === value) ? value : options[0]?.value;
  const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const last = options.length - 1;
    let next: number;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp': next = index === 0 ? last : index - 1; break;
      case 'ArrowRight':
      case 'ArrowDown': next = index === last ? 0 : index + 1; break;
      case 'Home': next = 0; break;
      case 'End': next = last; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    const target = options[next].value;
    buttons.current.get(target)?.focus();
    if (target !== value) onChange(target);
  };

  return (
    <div className={`v3-share-seg${stacked ? ' v3-share-seg-stack' : ''}`} role="radiogroup" aria-label={label}>
      {options.map((option, index) => (
        <button key={option.value}
          ref={(button) => { if (button) buttons.current.set(option.value, button); else buttons.current.delete(option.value); }}
          type="button" role="radio" aria-checked={value === option.value} tabIndex={entry === option.value ? 0 : -1}
          title={option.title} data-testid={option.testId} onKeyDown={(event) => onKey(event, index)}
          onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}
