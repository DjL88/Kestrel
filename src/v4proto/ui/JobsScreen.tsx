/**
 * Jobs: everything the app is doing in bulk, and a receipt for each when it ends. Import is always the first receipt:
 * how many were read, that originals were not touched, how many are best, and which are held for a person to look at.
 */
import { useRef, useState } from 'react';
import type { V4Engine } from '../engine/engine';
import { editList, useSnapshot } from './App';
import { Icon } from './Icon';

const time = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export function JobsScreen({ engine, onOpen }: { engine: V4Engine; onOpen: (id: string, where: 'edit' | 'export') => void }) {
  const snap = useSnapshot(engine);
  const { total, ready, reading, unreadable } = snap.counts;
  const best = snap.photos.filter((p) => p.tier === 'best').length;
  const look = snap.photos.filter((p) => p.tier === 'look');
  const jobs = engine.jobs();
  const finish = editList(engine);
  const held = look.filter((p) => p.decision !== 'keep');
  const kept = snap.counts.kept > 0;
  const files = finish.reduce((n, p) => n + engine.filesFor(p.id), 0);
  const details = engine.details();
  const [running, setRunning] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const name = (id: string) => snap.photos.find((p) => p.id === id)?.name ?? id;
  const run = async () => {
    const controller = new AbortController();
    stop.current = controller; setRunning(true);
    try {
      for (const p of finish) { if (controller.signal.aborted) break; await engine.openEdit(p.id); }
      await engine.exportFormats(finish.map((p) => p.id), null, 0.92, () => {}, controller.signal);
    } finally { setRunning(false); }
  };
  return (
    <main className="v4-main">
      <div className="if-jobs">
        <h2 className="if-title">Jobs</h2>
        <p className="muted small">On this device · works offline</p>
        {ready > 0 && (
          <section className="if-job if-finish" data-testid="job-finish">
            <div className="v4-row"><b className="grow">Finish the shoot</b><span className="muted">{finish.length} photo{finish.length === 1 ? '' : 's'}</span></div>
            <ul className="if-receipt small">
              <li><Icon name="check" /> {kept ? 'The ones you kept' : 'The suggested best'}, each with its edit</li>
              <li><Icon name="check" /> {files} file{files === 1 ? '' : 's'} in their formats, full size{details.on ? ', with details' : ''}</li>
              {held.length > 0 && <li><Icon name="alert" /> {held.length} held for you to look at, not included</li>}
            </ul>
            <div className="v4-row">
              {running
                ? <button type="button" className="btn" onClick={() => stop.current?.abort()}>Stop after this file</button>
                : <button type="button" className="btn main" disabled={files === 0 || reading > 0} onClick={() => void run()} data-testid="job-finish-go">Finish {finish.length}</button>}
              {held.length > 0 && <button type="button" className="btn quiet" onClick={() => onOpen(held[0].id, 'edit')}>Look at {held.length}</button>}
            </div>
          </section>
        )}
        <section className={`if-job${reading ? '' : ' done'}`} data-testid="job-import">
          <div className="v4-row"><b className="grow">Import</b>{reading ? <span className="muted">{ready + unreadable} of {total}</span> : <Icon name="check" />}</div>
          {reading > 0 && <div className="v4-progress" aria-hidden="true"><span style={{ width: `${Math.round(((ready + unreadable) / Math.max(1, total)) * 100)}%` }} /></div>}
          <ul className="if-receipt">
            <li>{ready} read · originals untouched</li>
            <li>{best} best · {look.length} to look at</li>
            {unreadable > 0 && <li>{unreadable} could not be opened</li>}
          </ul>
          {look.length > 0 && <button type="button" className="btn" onClick={() => onOpen(look[0].id, 'edit')}>Look at {look.length}</button>}
        </section>
        {jobs.map((job) => (
          <section key={job.id} className={`if-job${job.state === 'running' ? '' : ' done'}`} data-testid="job">
            <div className="v4-row"><b className="grow">{job.label}</b><span className="muted">{job.state === 'running' ? `${job.progress.done} of ${job.progress.total}` : `${time(job.endedAt ?? job.startedAt)}`}</span></div>
            {job.state === 'running' && <div className="v4-progress" aria-hidden="true"><span style={{ width: `${Math.round((job.progress.done / Math.max(1, job.progress.total)) * 100)}%` }} /></div>}
            {job.state === 'running' && job.progress.current && <p className="muted small">{job.progress.current}</p>}
            {job.state !== 'running' && (
              <ul className="if-receipt">
                <li>{job.progress.done - job.progress.failed.length} saved, full size</li>
                {job.progress.failed.map((f, i) => <li key={`${f.id}-${i}`}><Icon name="alert" /> {name(f.id)}: {f.message}</li>)}
                {job.state === 'stopped' && <li>Stopped by you</li>}
              </ul>
            )}
          </section>
        ))}
        <section className="if-job quiet">
          <div className="v4-row"><b className="grow">Cloud</b><span className="muted">Off</span></div>
          <p className="muted small">Heavy jobs can run in the cloud when it is connected. Nothing is uploaded until you turn it on.</p>
        </section>
      </div>
    </main>
  );
}
