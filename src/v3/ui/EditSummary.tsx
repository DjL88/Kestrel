/**
 * The calm summary at the top of Edit best: "40 of your 1,000 photos are ready to check", then ticked lines saying
 * how they were picked and edited, and the promise that originals are never changed.
 */
import type { V3Photo, V3Snapshot } from '../contract';
import { isEditing, isSettled } from './filters';
import { Icon } from './Icons';
import { useV3Settings } from './settings';
import { T, say } from './text';

export function EditSummary({ snapshot, picks }: { snapshot: V3Snapshot; picks: readonly V3Photo[] }) {
  const { autoEditAll } = useV3Settings();
  const settled = picks.filter((photo) => isSettled(photo.edit.status));
  // Edited with Auto only when Auto is actually applied: a photo opened as shot on the hand route is not counted.
  const edited = settled.filter((photo) => photo.edit.status === 'ready' && photo.edit.strength > 0).length;
  const left = settled.filter((photo) => photo.edit.status === 'left-as-shot').length;
  // Working only while something is queued or being edited; a failed pick, or one added by hand and not yet edited,
  // is not "in progress" and is counted on its own line instead.
  const working = picks.some((photo) => isEditing(photo.edit.status));
  const failed = picks.filter((photo) => photo.edit.status === 'failed').length;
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
        {!autoEditAll && <li><Icon name="modeSolo" /><span>{T.summaryByHand}</span></li>}
        {edited + left > 0 && <li><Icon name="tick" /><span>{left > 0 ? say('summaryEdited', { edited, left }) : say('summaryEditedAll', { edited })}</span></li>}
        {working && <li><Icon name="waiting" /><span>{say('summaryWorking', { done: settled.length, total: picks.length })}</span></li>}
        {failed > 0 && <li><Icon name="warning" /><span>{say('summaryFailed', { count: failed })}</span></li>}
        <li><Icon name="tick" /><span>{T.privacy}</span></li>
      </ul>
    </section>
  );
}
