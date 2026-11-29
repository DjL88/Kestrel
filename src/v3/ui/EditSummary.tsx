/**
 * The calm summary at the top of Edit best: "40 of your 1,000 photos are ready to check", then ticked lines saying
 * how they were picked and edited, and the promise that originals are never changed.
 */
import type { V3Photo, V3Snapshot } from '../contract';
import { isSettled } from './filters';
import { Icon } from './Icons';
import { T, say } from './text';

export function EditSummary({ snapshot, picks }: { snapshot: V3Snapshot; picks: readonly V3Photo[] }) {
  const settled = picks.filter((photo) => isSettled(photo.edit.status));
  const edited = settled.filter((photo) => photo.edit.status === 'ready').length;
  const left = settled.length - edited;
  const working = settled.length < picks.length;
  const summary = snapshot.lastPick;
  return (
    <section className="v3-summary" aria-labelledby="v3-summary-title">
      <h2 id="v3-summary-title">{say('summaryReady', { ready: settled.length, total: snapshot.counts.total })}</h2>
      <ul className="v3-ticks">
        {summary && (
          <li><Icon name="tick" /><span>
            {say('summaryPicked', { bursts: summary.bursts, scenes: summary.scenes })}
            {summary.personFirst > 0 && <> {say('summaryPersonFirst', { count: summary.personFirst })}</>}
          </span></li>
        )}
        {settled.length > 0 && <li><Icon name="tick" /><span>{left > 0 ? say('summaryEdited', { edited, left }) : say('summaryEditedAll', { edited })}</span></li>}
        {working && <li><Icon name="waiting" /><span>{say('summaryWorking', { done: settled.length, total: picks.length })}</span></li>}
        <li><Icon name="tick" /><span>{T.privacy}</span></li>
      </ul>
    </section>
  );
}
