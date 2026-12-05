/**
 * Jobs: a V2-style bar along the bottom of every place. Each running job shows its name, a progress bar, the percentage
 * and where it is in words. The Jobs button, or any running job in the bar, opens the Jobs list above the bar: what is
 * running (with Stop and Pause where the engine can), then a "Done" section, folded until opened, that names every photo
 * that needs a person: never a silent failure. Work keeps going whichever place is on screen. On a phone the bar is one
 * line above the tab bar, and the list opens as a sheet.
 */
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { batchUndone, bulkVersion, canUndoBatch, subscribeBulk, undoBatch, undoneWordsOf } from './bulk';
import type { V3Engine } from '../contract';
import type { MessageState } from './messageQueue';
import { RecentMessages } from './Messages';
import { overallPercent, percentOf, type JobsView, type Receipt, type ShellJob } from './jobs';
import { ShellIcon } from './ShellIcons';
import { canShowSaved, showSaved } from '../../providers/v3Save';
import { HybridPlaces, StageConsentCard } from './HybridStatus';
import { T, say } from './text';

/** V2's edge line: a slim accent line along the top of the Jobs bar for all running work, with a progressbar role and a
 * label in words for screen readers. Shown only while something runs; a still, part-filled stripe when the size is not
 * known yet (no motion, so calm and reduced motion need nothing extra). */
function JobsEdge({ view }: { view: JobsView }) {
  if (view.running.length === 0) return null;
  const value = overallPercent(view.running);
  const label = view.running.map((job) => job.title).join(' · ');
  return (
    <div className="v3-jobs-edge" role="progressbar" aria-label={label} data-testid="v3-jobs-edge"
      aria-valuemin={value === null ? undefined : 0} aria-valuemax={value === null ? undefined : 100} aria-valuenow={value ?? undefined}>
      <div className={value === null ? 'v3-jobs-edge-fill is-unknown' : 'v3-jobs-edge-fill'} style={value === null ? undefined : { width: `${Math.max(2, value)}%` }} />
    </div>
  );
}

const statusWord = (job: ShellJob) => job.word ?? (job.state === 'waiting' ? T.jobWaiting : job.state === 'paused' ? T.jobPausedWord : say('jobPercent', { value: percentOf(job.done, job.total) }));

/**
 * One running job in the list: name, progress, %, where it is, then its buttons (owner, 2 Dec: "can't pause or quit the
 * job"): Pause or Resume, and Stop last, a little apart, which asks once in the row ("Stop this job? Photos already done
 * stay done.") rather than in a dialog. Words on every button. On a computer they sit at the row's right; in the phone's
 * sheet, on a line of their own under the name and progress, each at least 44 px tall.
 */
function RunningJob({ job, engine }: { job: ShellJob; engine: Pick<V3Engine, 'stopJob' | 'pauseJob'> }) {
  const value = percentOf(job.done, job.total);
  const [asking, setAsking] = useState(false);
  const engineControls = !!job.engineId && (job.canPause || job.canStop);
  const canStop = !!job.onStop || (!!job.engineId && job.canStop);
  const canPause = !!job.engineId && job.canPause;
  const stop = () => { setAsking(false); if (job.onStop) job.onStop(); else engine.stopJob(job.engineId!); };
  const stopWord = job.onStop ? job.stopLabel ?? T.tetherStop : T.jobStop;
  const stopTip = job.onStop && !job.stopLabel ? T.tetherStopTip : T.jobTipStop;
  return (
    <li className="v3-job-item" data-testid="v3-running-job" data-state={job.state}>
      <p className="v3-job-item-line">
        <strong>{job.title}</strong>
        <span className="v3-jobs-status">{statusWord(job)}</span>
        <span className="v3-muted">{job.status}</span>
      </p>
      <progress max={100} value={value} aria-label={say('jobProgressLabel', { name: job.title, value })} />
      {(engineControls || job.onStop) && (
        <span className="v3-job-actions" role="group" aria-label={job.title}>
          {asking ? (
            <span className="v3-job-confirm" data-testid="v3-job-stop-ask">
              <span>{T.jobStopAsk}</span>
              <button type="button" className="v3-button v3-quiet" onClick={stop} data-testid="v3-job-stop-yes">{T.jobStopYes}</button>
              <button type="button" className="v3-button v3-quiet" onClick={() => setAsking(false)} autoFocus data-testid="v3-job-stop-no">{T.jobKeepGoing}</button>
            </span>
          ) : (
            <>
              {canPause && (
                <button type="button" className="v3-button v3-quiet v3-job-pause" title={job.state === 'paused' ? T.jobTipResume : T.jobTipPause}
                  onClick={() => engine.pauseJob(job.engineId!, job.state !== 'paused')} data-testid="v3-job-pause">
                  <span>{job.state === 'paused' ? T.jobResume : T.jobPause}</span>
                </button>
              )}
              {canStop && (
                <button type="button" className="v3-button v3-quiet v3-job-stop" title={stopTip} onClick={() => setAsking(true)} data-testid="v3-job-stop">
                  <span>{stopWord}</span>
                </button>
              )}
            </>
          )}
        </span>
      )}
    </li>
  );
}

/** The Jobs list: running first, then Done (folded until opened). */
export function JobsList({ view, messages, engine }: { view: JobsView; messages: MessageState; engine: Pick<V3Engine, 'stopJob' | 'pauseJob'> }) {
  return (
    <div className="v3-jobs-list" data-testid="v3-jobs-list">
      <h3 className="v3-small-heading">{T.jobsRunningHeading}</h3>
      {view.running.length === 0 ? <p className="v3-muted">{T.jobsNone}</p> : (
        <ul className="v3-job-items">{view.running.map((job) => <RunningJob key={job.id} job={job} engine={engine} />)}</ul>
      )}
      <HybridPlaces />
      <details className="v3-jobs-done-list" data-testid="v3-jobs-done">
        <summary title={T.jobsTipDone}>
          <strong>{T.jobsDoneHeading}</strong> <span className="v3-muted">{view.receipts.length > 0 ? `· ${view.receipts.length}` : ''}</span>
        </summary>
        {view.receipts.length === 0 ? <p className="v3-muted">{T.jobsDoneEmpty}</p> : (
          <ol className="v3-receipt-list">
            {view.receipts.map((receipt) => <DoneCard key={receipt.id} receipt={receipt} />)}
          </ol>
        )}
        <RecentMessages state={messages} />
      </details>
    </div>
  );
}

/** A batch's Undo (Set subject…, Apply edits to selected…): the whole change in one step, then "Undone". */
function BatchUndo({ id }: { id: string }) {
  useSyncExternalStore(subscribeBulk, bulkVersion, bulkVersion);
  const [back, setBack] = useState<number | null>(null);
  const [later, setLater] = useState(false);
  if (batchUndone(id)) {
    const own = undoneWordsOf(id);
    return <p className="v3-muted" role="status" data-testid="v3-receipt-undone">{own ?? (back !== null ? say('bulkUndone', { count: back }) : T.bulkUndoneMark)}</p>;
  }
  if (!canUndoBatch(id)) return null;
  const undo = () => {
    const count = undoBatch(id);
    setLater(count === null);
    if (count !== null) setBack(count);
  };
  return (
    <p>
      <button type="button" className="v3-shell-button" data-testid="v3-receipt-undo" title={T.tipBulkUndo} onClick={undo}>
        <ShellIcon name="undo" size={14} /> <span>{T.bulkUndo}</span>
      </button>
      {later && <span className="v3-muted" role="status"> {T.combineUndoLater}</span>}
    </p>
  );
}

function DoneCard({ receipt }: { receipt: Receipt }) {
  return (
    <li className="v3-receipt" data-testid="v3-receipt">
      <p className="v3-receipt-title">
        <ShellIcon name={receipt.failed ? 'warning' : 'tick'} size={16} />
        <strong>{receipt.title}</strong>
      </p>
      <p>{receipt.summary}</p>
      {receipt.notes.map((note) => <p key={note}>{note}</p>)}
      <BatchUndo id={receipt.id} />
      {receipt.reveal && canShowSaved() && (
        <p>
          <button type="button" className="v3-shell-button" data-testid="v3-receipt-show" title={T.savedTipShowFolder} onClick={() => { void showSaved(receipt.reveal!); }}>
            {T.savedShowFolder}
          </button>
        </p>
      )}
      {receipt.items.length > 0 && (
        <details>
          <summary>{say('badgePhotos', { count: receipt.items.length })}</summary>
          <ul className="v3-receipt-items">
            {receipt.items.map((item, index) => (
              <li key={`${item.photoId ?? item.name}-${index}`}><span className="v3-receipt-name">{item.name}</span> <span className="v3-muted">· {item.reason}</span></li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export function JobsBar({ view, messages, engine, open, onToggle, compact, marker, desktopPhotoSave }: {
  view: JobsView;
  messages: MessageState;
  engine: Pick<V3Engine, 'stopJob' | 'pauseJob'>;
  open: boolean;
  onToggle: () => void;
  /** Phone: one line, and the list opens as a sheet (the shell renders it). */
  compact: boolean;
  marker: 'done' | 'failed' | null;
  /** Persistent local photo-save feedback belongs in the desktop status bar, not among the header actions. */
  desktopPhotoSave?: ReactNode;
}) {
  const latest = view.receipts[0];
  if (compact) {
    const job = view.running[0];
    // Always shown (owner, 30 Nov 2026: no Jobs tab, the jobs live along the bottom), so the Jobs list is one tap away.
    return (
      <button type="button" className="v3-jobs-line" onClick={onToggle} data-testid="v3-jobs-line" aria-haspopup="dialog" title={T.jobsTipOpen}>
        <JobsEdge view={view} />
        <ShellIcon name="jobs" size={18} />
        {job ? (
          <>
            <span className="v3-jobs-name">{job.title}</span>
            <progress max={100} value={percentOf(job.done, job.total)} aria-label={job.title} />
            <span className="v3-jobs-status">{statusWord(job)}</span>
          </>
        ) : marker ? (
          <span className="v3-jobs-name">{latest?.title} · {marker === 'failed' ? T.markerFailed : T.markerDone}</span>
        ) : (
          <span className="v3-jobs-name">{T.jobsLabel} <span className="v3-muted">· {T.jobsNone}</span></span>
        )}
      </button>
    );
  }
  return (
    <footer className="v3-jobs" aria-label={T.jobsLabel} data-testid="v3-jobs-bar">
      <JobsEdge view={view} />
      <StageConsentCard />
      <div className="v3-jobs-panel" id="v3-jobs-panel" hidden={!open}>
        {open && <JobsList view={view} messages={messages} engine={engine} />}
      </div>
      <div className="v3-jobs-row">
        <strong className="v3-jobs-label"><ShellIcon name="jobs" size={18} />{T.jobsLabel}</strong>
        {view.running.length === 0 && <span className="v3-muted v3-jobs-idle">{T.jobsNone}</span>}
        {view.running.map((job) => {
          const value = percentOf(job.done, job.total);
          // The running job itself opens the list (owner: "I click on jobs as it's running slow").
          return (
            <button key={job.id} type="button" className="v3-job" data-testid="v3-job" onClick={onToggle} aria-expanded={open}
              aria-controls="v3-jobs-panel" title={T.jobsTipOpen}>
              <span className="v3-jobs-name">{job.title}</span>
              <progress max={100} value={value} aria-label={job.title} />
              <span className="v3-jobs-status">{statusWord(job)}</span>
              <span className="v3-muted">{job.status}</span>
            </button>
          );
        })}
        {latest && view.running.length === 0 && (
          <span className="v3-jobs-done">
            <ShellIcon name={latest.failed ? 'warning' : 'tick'} size={16} />
            <span>{latest.title}</span>
            {latest.notes[0] && <span className="v3-muted">· {latest.notes[0]}</span>}
          </span>
        )}
        {desktopPhotoSave && <div className="v3-jobs-photo-save">{desktopPhotoSave}</div>}
        <button type="button" className="v3-shell-button" aria-expanded={open} aria-controls="v3-jobs-panel" onClick={onToggle}
          aria-keyshortcuts="J" title={T.jobsTipOpen} data-testid="v3-jobs-toggle">
          <span>{open ? T.jobsHideList : T.jobsShowList}</span>
          <kbd className="v3-jobs-key" aria-hidden="true">J</kbd>
          <ShellIcon name={open ? 'down' : 'up'} size={16} />
          {marker && !open && (
            <span className="v3-jobs-new" data-marker={marker} title={marker === 'failed' ? T.markerFailed : T.markerDone} data-testid="v3-jobs-new">
              {marker === 'failed' ? <ShellIcon name="warning" size={16} /> : <span className="v3-jobs-new-dot" aria-hidden="true" />}
              <span>{marker === 'failed' ? T.markerFailed : T.markerDone}</span>
            </span>
          )}
        </button>
      </div>
    </footer>
  );
}
