/**
 * Jobs: everything the app is doing in bulk, and a receipt for each when it ends. Import is always the first receipt:
 * how many were read, that originals were not touched, how many are best, and which are held for a person to look at.
 */
import type { V4Engine } from '../engine/engine';
import { useSnapshot } from './App';
import { Icon } from './Icon';

const time = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export function JobsScreen({ engine, onOpen }: { engine: V4Engine; onOpen: (id: string, where: 'edit' | 'export') => void }) {
  const snap = useSnapshot(engine);
  const { total, ready, reading, unreadable } = snap.counts;
  const best = snap.photos.filter((p) => p.tier === 'best').length;
  const look = snap.photos.filter((p) => p.tier === 'look');
  const jobs = engine.jobs();
  return (
    <main className="v4-main">
      <div className="if-jobs">
        <h2 className="if-title">Jobs</h2>
        <p className="muted small">On this device · works offline</p>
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
          <section key={job.id} className={`if-job${job.state === 'running' ? '' : ' done'}`}>
            <div className="v4-row"><b className="grow">{job.label}</b><span className="muted">{job.state === 'running' ? `${job.progress.done} of ${job.progress.total}` : `${time(job.endedAt ?? job.startedAt)}`}</span></div>
            {job.state === 'running' && <div className="v4-progress" aria-hidden="true"><span style={{ width: `${Math.round((job.progress.done / Math.max(1, job.progress.total)) * 100)}%` }} /></div>}
            {job.state === 'running' && job.progress.current && <p className="muted small">{job.progress.current}</p>}
            {job.state !== 'running' && (
              <ul className="if-receipt">
                <li>{job.progress.done - job.progress.failed.length} saved, full size</li>
                {job.progress.failed.length > 0 && <li>{job.progress.failed.length} could not be saved</li>}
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
