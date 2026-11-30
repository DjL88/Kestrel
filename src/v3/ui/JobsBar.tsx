/**
 * Jobs: a V2-style bar along the bottom of every place. Each running job shows its name, a progress bar, the percentage
 * and where it is in words; finished jobs fold into one line, and "Receipts" opens the full receipts above the bar.
 * Work keeps going whichever place is on screen. On a phone the bar is one line above the tab bar, and the receipts open
 * as a sheet. Receipts name every photo that needs a person: never a silent failure.
 */
import type { MessageState } from './messageQueue';
import { RecentMessages } from './Messages';
import { useState } from 'react';
import { openSaved, showSavedInFolder } from '../engine/saveFile';
import { percentOf, type JobsView, type Receipt, type ReceiptFile } from './jobs';
import { ShellIcon } from './ShellIcons';
import { T, say } from './text';

export function JobsReceipts({ view, messages }: { view: JobsView; messages: MessageState }) {
  return (
    <div className="v3-receipts" data-testid="v3-receipts">
      <h3 className="v3-small-heading">{T.receiptsHeading}</h3>
      {view.receipts.length === 0 ? <p className="v3-muted">{T.receiptsEmpty}</p> : (
        <ol className="v3-receipt-list">
          {view.receipts.map((receipt) => <ReceiptCard key={receipt.id} receipt={receipt} />)}
        </ol>
      )}
      <RecentMessages state={messages} />
    </div>
  );
}

function ReceiptCard({ receipt }: { receipt: Receipt }) {
  return (
    <li className="v3-receipt" data-testid="v3-receipt">
      <p className="v3-receipt-title">
        <ShellIcon name={receipt.failed ? 'warning' : 'tick'} size={16} />
        <strong>{receipt.title}</strong>
      </p>
      <p>{receipt.summary}</p>
      {receipt.notes.map((note) => <p key={note}>{note}</p>)}
      {receipt.files && receipt.files.length > 0 && <SavedFiles files={receipt.files} />}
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

/** Most files listed by name in a receipt; the rest are in the same folder. */
const LIST_FILES = 6;

/**
 * The files an export saved, by name. In the desktop app each has Open and Show in folder (text buttons, reachable by
 * keyboard); a browser download's folder is the browser's, so it is named only.
 */
function SavedFiles({ files }: { files: readonly ReceiptFile[] }) {
  const [problem, setProblem] = useState<string | null>(null);
  const act = (file: ReceiptFile, how: 'open' | 'show') => {
    if (!file.path) return;
    setProblem(null);
    void (how === 'open' ? openSaved(file.path) : showSavedInFolder(file.path)).then((ok) => {
      if (!ok) setProblem(say('saveOpenFailed', { folder: file.folder ?? file.path ?? '' }));
    });
  };
  return (
    <>
      <ul className="v3-receipt-items v3-receipt-files" data-testid="v3-receipt-files">
        {files.slice(0, LIST_FILES).map((file, index) => (
          <li key={`${file.path ?? file.name}-${index}`}>
            <span className="v3-receipt-name">{file.name}</span>
            {file.path && (
              <span className="v3-receipt-actions">
                <button type="button" className="v3-link-button" onClick={() => act(file, 'open')} data-testid="v3-receipt-open">{T.saveOpenFile}</button>
                <button type="button" className="v3-link-button" onClick={() => act(file, 'show')} data-testid="v3-receipt-show">{T.saveShowInFolder}</button>
              </span>
            )}
          </li>
        ))}
        {files.length > LIST_FILES && <li className="v3-muted">{say('badgePhotos', { count: files.length - LIST_FILES })}</li>}
      </ul>
      {problem && <p role="status">{problem}</p>}
    </>
  );
}

export function JobsBar({ view, messages, open, onToggle, compact, marker }: {
  view: JobsView;
  messages: MessageState;
  open: boolean;
  onToggle: () => void;
  /** Phone: one line, and the receipts open as a sheet (the shell renders it). */
  compact: boolean;
  marker: 'done' | 'failed' | null;
}) {
  const latest = view.receipts[0];
  if (compact) {
    const job = view.running[0];
    if (!job && !marker) return null;
    return (
      <button type="button" className="v3-jobs-line" onClick={onToggle} data-testid="v3-jobs-line" aria-haspopup="dialog">
        <ShellIcon name="jobs" size={18} />
        {job ? (
          <>
            <span className="v3-jobs-name">{job.title}</span>
            <progress max={100} value={percentOf(job.done, job.total)} aria-label={job.title} />
            <span className="v3-jobs-status">{say('jobPercent', { value: percentOf(job.done, job.total) })}</span>
          </>
        ) : (
          <span className="v3-jobs-name">{latest?.title} · {marker === 'failed' ? T.markerFailed : T.markerDone}</span>
        )}
      </button>
    );
  }
  return (
    <footer className="v3-jobs" aria-label={T.jobsLabel} data-testid="v3-jobs-bar">
      <div className="v3-jobs-panel" id="v3-jobs-panel" hidden={!open}>
        {open && <JobsReceipts view={view} messages={messages} />}
      </div>
      <div className="v3-jobs-row">
        <strong className="v3-jobs-label"><ShellIcon name="jobs" size={18} />{T.jobsLabel}</strong>
        {view.running.length === 0 && <span className="v3-muted v3-jobs-idle">{T.jobsNone}</span>}
        {view.running.map((job) => {
          const value = percentOf(job.done, job.total);
          return (
            <div key={job.id} className="v3-job" data-testid="v3-job">
              <span className="v3-jobs-name">{job.title}</span>
              <progress max={100} value={value} aria-label={job.title} />
              <span className="v3-jobs-status">{job.state === 'waiting' ? T.jobWaiting : say('jobPercent', { value })}</span>
              <span className="v3-muted">{job.status}</span>
            </div>
          );
        })}
        {latest && (
          <span className="v3-jobs-done">
            <ShellIcon name={latest.failed ? 'warning' : 'tick'} size={16} />
            <span>{latest.title}</span>
            {latest.notes[0] && <span className="v3-muted">· {latest.notes[0]}</span>}
          </span>
        )}
        <button type="button" className="v3-shell-button" aria-expanded={open} aria-controls="v3-jobs-panel" onClick={onToggle} data-testid="v3-receipts-toggle">
          <span>{open ? T.receiptsHide : T.receiptsShow}</span>
          <ShellIcon name={open ? 'down' : 'up'} size={16} />
          {marker && !open && <span className="v3-marker" data-marker={marker}>{marker === 'failed' ? T.markerFailed : T.markerDone}</span>}
        </button>
      </div>
    </footer>
  );
}
