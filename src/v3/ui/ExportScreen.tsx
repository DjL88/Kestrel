/**
 * Screen 4, Export: which photos (every finished pick by default), JPEG full size, JPEG 2048 px or 16-bit TIFF, the
 * JPEG quality, then progress with each file's status and any failures listed plainly. Each file is a download.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { V3Engine, V3ExportProgress, V3ExportRequest, V3Snapshot } from '../contract';
import { CommitSlider } from './CommitSlider';
import { statusWord } from './editStatus';
import { fileStatuses, type FileExportStatus } from './exportStatus';
import { exportableByDefault, picksInOrder } from './filters';
import { Icon, type IconName } from './Icons';
import { T, known, percent, say } from './text';

type Choice = 'jpegFull' | 'jpeg2048' | 'tiff';

const CHOICES: readonly { value: Choice; label: 'formatJpegFull' | 'formatJpeg2048' | 'formatTiff' }[] = [
  { value: 'jpegFull', label: 'formatJpegFull' },
  { value: 'jpeg2048', label: 'formatJpeg2048' },
  { value: 'tiff', label: 'formatTiff' },
];

const FILE_STATUS: Record<FileExportStatus, { word: string; icon: IconName }> = {
  waiting: { word: T.exportWaiting, icon: 'waiting' },
  working: { word: T.exportWorking, icon: 'export' },
  saved: { word: T.exportSaved, icon: 'tick' },
  failed: { word: T.exportFailed, icon: 'warning' },
};

export function requestFor(ids: readonly string[], choice: Choice, quality: number): V3ExportRequest {
  return {
    photoIds: [...ids],
    format: choice === 'tiff' ? 'tiff16' : 'jpeg',
    longEdge: choice === 'jpeg2048' ? 2048 : null,
    quality: Math.min(1, Math.max(0.5, quality / 100)),
  };
}

export function ExportScreen({ engine, snapshot }: { engine: V3Engine; snapshot: V3Snapshot }) {
  const picks = useMemo(() => picksInOrder(snapshot.photos), [snapshot.photos]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(picks.filter(exportableByDefault).map((photo) => photo.id)));
  const [choice, setChoice] = useState<Choice>('jpegFull');
  const [quality, setQuality] = useState(92);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<V3ExportProgress | null>(null);
  const [outcome, setOutcome] = useState<'done' | 'stopped' | null>(null);
  const [runIds, setRunIds] = useState<string[]>([]);
  const abort = useRef<AbortController | null>(null);
  // Leaving this screen stops an export after the file in hand, so it is never left running with no way to stop it.
  useEffect(() => () => abort.current?.abort(), []);

  const ids = picks.filter((photo) => chosen.has(photo.id)).map((photo) => photo.id);
  const names = useMemo(() => new Map(snapshot.photos.map((photo) => [photo.id, photo.name])), [snapshot.photos]);
  const statuses = fileStatuses(runIds, progress, running, names);

  const toggle = (id: string, on: boolean) => setChosen((set) => { const next = new Set(set); if (on) next.add(id); else next.delete(id); return next; });

  const start = async () => {
    if (ids.length === 0 || running) return;
    const controller = new AbortController();
    abort.current = controller;
    setRunIds(ids);
    setRunning(true);
    setOutcome(null);
    setProgress({ done: 0, total: ids.length, current: null, failed: [] });
    try {
      const result = await engine.exportPhotos(requestFor(ids, choice, quality), setProgress, controller.signal);
      setProgress(result);
      setOutcome(controller.signal.aborted ? 'stopped' : 'done');
    } catch {
      setOutcome(controller.signal.aborted ? 'stopped' : 'done');
    } finally {
      setRunning(false);
      abort.current = null;
    }
  };

  const savedCount = [...statuses.values()].filter((status) => status === 'saved').length;
  const failed = progress?.failed ?? [];
  const live = running && progress
    ? say('exportProgress', { done: progress.done, total: progress.total })
    : outcome === 'done' ? say('exportDone', { done: savedCount })
      : outcome === 'stopped' ? say('exportStopped', { done: savedCount }) : '';

  return (
    <section className="v3-export" aria-labelledby="v3-export-title">
      <h2 id="v3-export-title">{T.exportHeading}</h2>
      <p className="v3-muted">{T.exportNote}</p>

      <fieldset className="v3-card" disabled={running}>
        <legend>{T.exportChoose}</legend>
        <div className="v3-row">
          <button type="button" className="v3-button v3-quiet v3-small" onClick={() => setChosen(new Set(picks.filter(exportableByDefault).map((photo) => photo.id)))}>{T.selectReady}</button>
          <button type="button" className="v3-button v3-quiet v3-small" onClick={() => setChosen(new Set())}>{T.selectNone}</button>
        </div>
        {picks.length === 0 ? <p className="v3-muted">{T.noPicks}</p> : (
          <ul className="v3-export-list">
            {picks.map((photo) => {
              const edit = statusWord(photo.edit.status);
              const file = runIds.includes(photo.id) ? FILE_STATUS[statuses.get(photo.id) ?? 'waiting'] : null;
              return (
                <li key={photo.id}>
                  <label className="v3-check">
                    <input type="checkbox" checked={chosen.has(photo.id)} onChange={(event) => toggle(photo.id, event.currentTarget.checked)} />
                    <span className="v3-export-name">{photo.name}</span>
                  </label>
                  <span className="v3-status"><Icon name={(file ?? edit).icon} size={14} /><span>{(file ?? edit).word}</span></span>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>

      <fieldset className="v3-card" disabled={running}>
        <legend>{T.formatHeading}</legend>
        {CHOICES.map((option) => (
          <label key={option.value} className="v3-check">
            <input type="radio" name="v3-format" value={option.value} checked={choice === option.value} onChange={() => setChoice(option.value)} />
            <span>{T[option.label]}</span>
          </label>
        ))}
        {choice !== 'tiff' && (
          <CommitSlider label={T.quality} min={50} max={100} step={1} value={quality} format={percent} onCommit={setQuality} disabled={running} />
        )}
      </fieldset>

      <div className="v3-row">
        <button type="button" className="v3-primary" disabled={ids.length === 0 || running} onClick={() => void start()}>
          <Icon name="export" /><span>{ids.length === 1 ? T.exportOne : say('exportMany', { count: ids.length })}</span>
        </button>
        {running && <button type="button" className="v3-button" onClick={() => abort.current?.abort()}>{T.exportStop}</button>}
      </div>
      {ids.length === 0 && !running && <p className="v3-muted">{T.exportNothing}</p>}

      {progress && (
        <div className="v3-card">
          <progress className="v3-progress" max={Math.max(1, progress.total)} value={progress.done} aria-label={say('exportProgress', { done: progress.done, total: progress.total })} />
          <p>{live}</p>
          {running && progress.current && <p className="v3-muted">{say('exportNow', { name: progress.current })}</p>}
        </div>
      )}
      <div className="v3-sr-only" role="status" aria-live="polite">{live}</div>

      {failed.length > 0 && (
        <section className="v3-card" aria-labelledby="v3-failed-title">
          <h3 id="v3-failed-title"><Icon name="warning" /> {T.exportFailedHeading}</h3>
          <ul className="v3-plain-list">
            {failed.map((item) => <li key={item.id}><strong>{names.get(item.id) ?? ''}</strong>: {known(item.message) ?? T.msgExportFailed}</li>)}
          </ul>
        </section>
      )}
    </section>
  );
}
