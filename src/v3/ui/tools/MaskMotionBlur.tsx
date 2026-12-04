import { useRef, useState, type PointerEvent } from 'react';
import type { MotionBlur } from '../../../core/motionBlur';
import { CommitSlider } from '../CommitSlider';
import { capturePointer } from '../input/capture';
import { num, percent, T } from '../text';

/** Screen coordinates and the renderer both run clockwise from horizontal. Either end is the same axis. */
function directionAt(event: PointerEvent<SVGSVGElement>): number | null {
  const rect = event.currentTarget.getBoundingClientRect();
  const x = event.clientX - (rect.left + rect.width / 2);
  const y = event.clientY - (rect.top + rect.height / 2);
  if (Math.hypot(x, y) < 5) return null; // the centre has no direction
  const degrees = Math.round(Math.atan2(y, x) * 180 / Math.PI);
  return ((degrees % 180) + 180) % 180;
}

/** Commit-only: real blur needs neighbouring pixels, not a GPU draft with the wrong effect. */
export function MaskMotionBlur({ value, onChange }: {
  value?: MotionBlur;
  onChange: (next: MotionBlur | undefined, label: string) => void;
}) {
  const amount = value?.amount ?? 0, angle = value?.angle ?? 0;
  const degrees = (n: number) => num(n) + '°';
  const [draft, setDraft] = useState<number | null>(null);
  const drag = useRef<{ id: number; latest: number } | null>(null);
  const direction = draft ?? angle;
  const commitAngle = (next: number) => onChange({ amount, angle: next }, `${T.maskMotionAngle} ${degrees(next)}`);
  const cancel = (id: number) => {
    if (drag.current?.id !== id) return;
    drag.current = null;
    setDraft(null);
  };
  return (
    <details data-testid="v3-mask-motion-blur">
      <summary>{T.maskMotionBlur}{amount > 0 ? ` · ${percent(amount)}` : ''}</summary>
      <CommitSlider label={T.maskMotionBlur} hint={T.maskMotionBlurHint} min={0} max={100} step={1}
        value={amount} format={percent} typeable testId="v3-mask-motion-amount"
        onCommit={next => onChange(next ? { amount: next, angle } : undefined, `${T.maskMotionBlur} ${percent(next)}`)} />
      {/* A pointer shortcut for the same value as the keyboard and typed slider below. */}
      <svg aria-hidden="true" width="56" height="56" viewBox="0 0 56 56"
        data-testid="v3-mask-motion-dial" data-angle={direction} data-active={amount ? 'yes' : 'no'}
        style={{ display: 'block', touchAction: amount ? 'none' : 'auto', cursor: amount ? (draft === null ? 'grab' : 'grabbing') : 'default',
          color: 'var(--text-primary)', opacity: amount ? 1 : 0.5 }}
        onPointerDown={(event) => {
          if (!amount || !event.isPrimary || event.button !== 0 || drag.current) return;
          event.preventDefault();
          capturePointer(event.currentTarget, event.pointerId);
          const next = directionAt(event) ?? angle;
          drag.current = { id: event.pointerId, latest: next };
          setDraft(next);
        }}
        onPointerMove={(event) => {
          const held = drag.current;
          if (!held || held.id !== event.pointerId) return;
          const next = directionAt(event);
          if (next === null) return;
          held.latest = next;
          setDraft(next);
        }}
        onPointerUp={(event) => {
          const held = drag.current;
          if (!held || held.id !== event.pointerId) return;
          const next = directionAt(event) ?? held.latest;
          cancel(event.pointerId);
          if (amount && next !== angle) commitAngle(next);
        }}
        onPointerCancel={(event) => cancel(event.pointerId)}
        onLostPointerCapture={(event) => cancel(event.pointerId)}
        onPointerLeave={(event) => { if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) cancel(event.pointerId); }}>
        <title>{T.maskMotionAngle}</title>
        <circle cx="28" cy="28" r="24" fill="var(--bg-surface-raised)" stroke="currentColor" opacity="0.65" />
        <g transform={`rotate(${direction} 28 28)`} fill="currentColor">
          <path d="M12 28H44" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <circle cx="12" cy="28" r="2.5" /><circle cx="44" cy="28" r="2.5" />
        </g>
      </svg>
      <CommitSlider label={T.maskMotionAngle} min={0} max={179} step={1} value={angle} format={degrees}
        disabled={!amount} typeable testId="v3-mask-motion-angle"
        onCommit={commitAngle} />
    </details>
  );
}
