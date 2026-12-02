import type { MotionBlur } from '../../../core/motionBlur';
import { CommitSlider } from '../CommitSlider';
import { num, percent, T } from '../text';

/** Commit-only: real blur needs neighbouring pixels, not a GPU draft with the wrong effect. */
export function MaskMotionBlur({ value, onChange }: {
  value?: MotionBlur;
  onChange: (next: MotionBlur | undefined, label: string) => void;
}) {
  const amount = value?.amount ?? 0, angle = value?.angle ?? 0;
  const degrees = (n: number) => num(n) + '°';
  return (
    <details data-testid="v3-mask-motion-blur">
      <summary>{T.maskMotionBlur}{amount > 0 ? ` · ${percent(amount)}` : ''}</summary>
      <CommitSlider label={T.maskMotionBlur} hint={T.maskMotionBlurHint} min={0} max={100} step={1}
        value={amount} format={percent} typeable testId="v3-mask-motion-amount"
        onCommit={next => onChange(next ? { amount: next, angle } : undefined, `${T.maskMotionBlur} ${percent(next)}`)} />
      <CommitSlider label={T.maskMotionAngle} min={0} max={179} step={1} value={angle} format={degrees}
        disabled={!amount} typeable testId="v3-mask-motion-angle"
        onCommit={next => onChange({ amount, angle: next }, `${T.maskMotionAngle} ${degrees(next)}`)} />
    </details>
  );
}
