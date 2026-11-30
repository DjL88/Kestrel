/**
 * Screen 4, Export: which photos (every finished pick by default), which formats (as many as wanted: the whole picture
 * at full size or 2048 px, Instagram 4:5 and 1:1, a 9:16 story, 3:2 and 16:9, the shaped ones cropped round the
 * subject), JPEG or 16-bit TIFF and the JPEG quality, then progress with each photo's status, every file saved and how
 * it was framed, and any failures listed plainly. Each file is a download.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { V3Engine, V3ExportFormat, V3ExportProgress, V3ExportRequest, V3FormatId, V3FrameFit, V3Snapshot } from '../contract';
import { V3_FORMATS, cleanFormats } from '../engine/formats';
import { CommitSlider } from './CommitSlider';
import { statusWord } from './editStatus';
import { fileStatuses, type FileExportStatus } from './exportStatus';
import { exportableByDefault, picksInOrder } from './filters';
import { Icon, type IconName } from './Icons';
import { T, known, percent, say, type TextKey } from './text';

const FORMAT_WORDS: Record<V3FormatId, TextKey> = {
  full: 'fmtFull', long2048: 'fmtLong2048', ig45: 'fmtIg45', ig11: 'fmtIg11', story: 'fmtStory', r32: 'fmtR32', r169: 'fmtR169',
};

/** How each file was framed, in words (never colour alone); the two worth a second look carry the warning mark. */
const FIT_WORDS: Record<V3FrameFit, { key: TextKey; look: boolean }> = {
  whole: { key: 'fitWhole', look: false },
  subject: { key: 'fitSubject', look: false },
  tight: { key: 'fitTight', look: true },
  'kept-whole': { key: 'fitKeptWhole', look: true },
  focus: { key: 'fitFocus', look: true },
  centred: { key: 'fitCentred', look: true },
};

const FILE_STATUS: Record<FileExportStatus, { word: string; icon: IconName }> = {
  waiting: { word: T.exportWaiting, icon: 'waiting' },
  working: { word: T.exportWorking, icon: 'export' },
  saved: { word: T.exportSaved, icon: 'tick' },
  failed: { word: T.exportFailed, icon: 'warning' },
};

/** Long labels wrap on a phone rather than run off the screen. */
const WRAP = { whiteSpace: 'normal' } as const;

export function requestFor(ids: readonly string[], formats: readonly V3FormatId[], file: V3ExportFormat, quality: number): V3ExportRequest {
  const chosen = cleanFormats(formats);
  return {
    photoIds: [...ids],
    format: file === 'tiff16' ? 'tiff16' : 'jpeg',
    longEdge: chosen.length === 1 && chosen[0] === 'long2048' ? 2048 : null,
    quality: Math.min(1, Math.max(0.5, quality / 100)),
    formats: chosen,
  };
}

function sizeWords(id: V3FormatId): string {
  const spec = V3_FORMATS.find((format) => format.id === id);
  if (!spec) return '';
  if (spec.width > 0 && spec.height > 0) return say('fmtSize', { width: spec.width, height: spec.height });
  return spec.longEdge ? '' : T.fmtFullSize;
}

export function ExportScreen({ engine, snapshot }: { engine: V3Engine; snapshot: V3Snapshot }) {
  const picks = useMemo(() => picksInOrder(snapshot.photos), [snapshot.photos]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(picks.filter(exportableByDefault).map((photo) => photo.id)));
  const [formats, setFormats] = useState<ReadonlySet<V3FormatId>>(() => new Set<V3FormatId>(['full']));
  const [file, setFile] = useState<V3ExportFormat>('jpeg');
  const [quality, setQuality] = useState(92);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<V3ExportProgress | null>(null);
  const [outcome, setOutcome] = useState<'done' | 'stopped' | null>(null);
  const [runIds, setRunIds] = useState<string[]>([]);
  const abort = useRef<AbortController | null>(null);
  // Leaving this screen stops an export after the file in hand, so it is never left running with no way to stop it.
  useEffect(() => () => abort.current?.abort(), []);

  const ids = picks.filter((photo) => chosen.has(photo.id)).map((photo) => photo.id);
  const formatList = cleanFormats([...formats]);
  const names = useMemo(() => new Map(snapshot.photos.map((photo) => [photo.id, photo.name])), [snapshot.photos]);
  const statuses = fileStatuses(runIds, progress, running, names);
  const canStart = ids.length > 0 && formatList.length > 0 && !running;

  const toggle = (id: string, on: boolean) => setChosen((set) => { const next = new Set(set); if (on) next.add(id); else next.delete(id); return next; });
  const toggleFormat = (id: V3FormatId, on: boolean) => setFormats((set) => { const next = new Set(set); if (on) next.add(id); else next.delete(id); return next; });

  const start = async () => {
    if (!canStart) return;
    const controller = new AbortController();
    abort.current = controller;
    setRunIds(ids);
    setRunning(true);
    setOutcome(null);
    setProgress({ done: 0, total: ids.length, current: null, failed: [], files: [] });
    try {
      const result = await engine.exportPhotos(requestFor(ids, formatList, file, quality), setProgress, controller.signal);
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
  const saved = progress?.files ?? [];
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
              const status = runIds.includes(photo.id) ? FILE_STATUS[statuses.get(photo.id) ?? 'waiting'] : null;
              return (
                <li key={photo.id}>
                  <label className="v3-check">
                    <input type="checkbox" checked={chosen.has(photo.id)} onChange={(event) => toggle(photo.id, event.currentTarget.checked)} />
                    <span className="v3-export-name">{photo.name}</span>
                  </label>
                  <span className="v3-status"><Icon name={(status ?? edit).icon} size={14} /><span>{(status ?? edit).word}</span></span>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>

      <fieldset className="v3-card" disabled={running} data-testid="v3-export-formats">
        <legend>{T.formatsHeading}</legend>
        <p className="v3-muted">{T.formatsNote}</p>
        {V3_FORMATS.map((format) => {
          const size = sizeWords(format.id);
          return (
            <label key={format.id} className="v3-check" style={WRAP}>
              <input type="checkbox" value={format.id} checked={formats.has(format.id)} onChange={(event) => toggleFormat(format.id, event.currentTarget.checked)} />
              <span>{T[FORMAT_WORDS[format.id]]}{size && <span className="v3-muted"> · {size}</span>}</span>
            </label>
          );
        })}
        <p className="v3-muted">{T.exportLightNote}</p>
      </fieldset>

      <fieldset className="v3-card" disabled={running}>
        <legend>{T.fileTypeHeading}</legend>
        <label className="v3-check">
          <input type="radio" name="v3-file-type" value="jpeg" checked={file === 'jpeg'} onChange={() => setFile('jpeg')} />
          <span>{T.fileJpeg}</span>
        </label>
        <label className="v3-check">
          <input type="radio" name="v3-file-type" value="tiff16" checked={file === 'tiff16'} onChange={() => setFile('tiff16')} />
          <span>{T.fileTiff}</span>
        </label>
        {file === 'jpeg' && (
          <CommitSlider label={T.quality} min={50} max={100} step={1} value={quality} format={percent} onCommit={setQuality} disabled={running} />
        )}
      </fieldset>

      <div className="v3-row">
        <button type="button" className="v3-primary" disabled={!canStart} onClick={() => void start()}>
          <Icon name="export" /><span>{ids.length === 1 ? T.exportOne : say('exportMany', { count: ids.length })}</span>
        </button>
        {running && <button type="button" className="v3-button" onClick={() => abort.current?.abort()}>{T.exportStop}</button>}
        {canStart && formatList.length > 1 && <span className="v3-muted">{say('exportFilesCount', { count: ids.length * formatList.length })}</span>}
      </div>
      {ids.length === 0 && !running && <p className="v3-muted">{T.exportNothing}</p>}
      {ids.length > 0 && formatList.length === 0 && !running && <p className="v3-muted">{T.exportPickFormat}</p>}

      {progress && (
        <div className="v3-card">
          <progress className="v3-progress" max={Math.max(1, progress.total)} value={progress.done} aria-label={say('exportProgress', { done: progress.done, total: progress.total })} />
          <p>{live}</p>
          {running && progress.current && <p className="v3-muted">{say('exportNow', { name: names.get(progress.current) ?? progress.current })}</p>}
        </div>
      )}
      <div className="v3-sr-only" role="status" aria-live="polite">{live}</div>

      {saved.length > 0 && (
        <section className="v3-card" aria-labelledby="v3-files-title" data-testid="v3-export-files">
          <h3 id="v3-files-title"><Icon name="tick" /> {T.filesHeading}</h3>
          <ul className="v3-plain-list">
            {saved.map((item) => {
              const fit = FIT_WORDS[item.fit];
              return (
                <li key={item.name}>
                  <strong>{item.name}</strong> · {say('filePixels', { width: item.width, height: item.height })} · {fit.look && <Icon name="warning" size={14} />} {T[fit.key]}
                </li>
              );
            })}
          </ul>
        </section>
      )}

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
