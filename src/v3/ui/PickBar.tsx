/**
 * "Pick my best": how many (20 to 50, never more than there are measured photos; the engine suggests a number from the
 * shoot), then one big button that picks with variety, starts the edits and moves to Edit best.
 */
import { useId, useState } from 'react';
import type { V3Engine, V3Snapshot } from '../contract';
import { clampCount } from './format';
import { Icon } from './Icons';
import { T, num, say } from './text';

export const PICK_MIN = 20;
export const PICK_MAX = 50;

export function PickBar({ engine, snapshot, onEdit }: { engine: V3Engine; snapshot: V3Snapshot; onEdit: () => void }) {
  const sliderId = useId();
  const [chosen, setChosen] = useState<number | null>(null);
  const measured = snapshot.photos.reduce((sum, photo) => sum + (photo.measures && photo.decision !== 'reject' ? 1 : 0), 0);
  const low = Math.min(PICK_MIN, measured);
  const high = Math.min(PICK_MAX, measured);
  const count = clampCount(chosen ?? engine.suggestedCount(), low, high);
  const stillMeasuring = snapshot.counts.arriving > 0;

  const start = () => {
    if (count <= 0) return;
    engine.pick({ count, spreadBursts: true, spreadScenes: true });
    engine.editPicks();
    onEdit();
  };

  return (
    <section className="v3-pickbar" aria-labelledby={`${sliderId}-title`}>
      <div className="v3-pickbar-text">
        <h2 id={`${sliderId}-title`}>{T.pickHeading}</h2>
        <p className="v3-muted v3-pickbar-hint">{measured > 0 ? T.pickHint : T.noPhotosToPick}</p>
        {stillMeasuring && measured > 0 && <p className="v3-muted">{T.pickStillMeasuring}</p>}
      </div>
      {high > low && (
        <div className="v3-pickbar-count">
          <label htmlFor={sliderId}>{T.pickCount}</label>
          <input id={sliderId} type="range" className="inflight-slider" min={low} max={high} step={1} value={count}
            aria-valuetext={num(count)} onChange={(event) => setChosen(Number(event.currentTarget.value))} />
          <output htmlFor={sliderId} className="v3-count">{num(count)}</output>
        </div>
      )}
      <button type="button" className="v3-primary" disabled={count <= 0} onClick={start}>
        <Icon name="edit" size={20} /><span>{say('editBest', { count })}</span>
      </button>
    </section>
  );
}
