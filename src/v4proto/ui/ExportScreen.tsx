/**
 * Export: every format side by side on one board (as shot, 4:5, square, 9:16 and more), each framed around the
 * subject; drag inside a format to move its framing, double-click to reset it. Then where the job runs, and a framed
 * copy with the photo's details. One main button: export the chosen photos in the chosen formats, full size.
 */
import { useEffect, useRef, useState } from 'react';
import type { V4Engine } from '../engine/engine';
import { FORMATS, DEFAULT_FORMATS, MAX_PANELS, MAX_ZOOM, formatCrop, formatPixels, keepsSubject, type Format, type FormatId } from '../engine/formats';
import { placeJob, type CloudState } from '../engine/placement';
import type { ExportProgress, Photo } from '../engine/types';
import { detailsLine } from '../advice/details';
import { editList, useSnapshot } from './App';

const CARD_HEIGHT = 220;
const NO_CLOUD: CloudState = { connected: false, consented: false, online: typeof navigator === 'undefined' ? true : navigator.onLine };

function FormatCard({ engine, photo, format, url, size }: { engine: V4Engine; photo: Photo; format: Format; url: string; size: { width: number; height: number } }) {
  const subject = photo.measures?.subject.known ? photo.measures.subject.value : null;
  const own = engine.framing(photo.id)[format.id];
  const focus = own?.x !== undefined && own.y !== undefined ? { x: own.x, y: own.y } : (subject ? { x: subject.x + subject.w / 2, y: subject.y + subject.h / 2 } : null);
  const zoom = own?.zoom ?? 1, panels = format.ratio === null ? 1 : own?.panels ?? 1;
  const crop = formatCrop(format, size.width, size.height, focus, { zoom, panels });
  const ratio = (crop.w * size.width) / (crop.h * size.height);
  const height = Math.min(CARD_HEIGHT, (CARD_HEIGHT * 2.2) / Math.max(1, ratio)) * (ratio > 1.4 && panels === 1 ? 0.8 : 1);
  const width = height * ratio;
  const imgW = width / crop.w, imgH = height / crop.h;
  const drag = useRef<{ x: number; y: number; fx: number; fy: number } | null>(null);
  const keeps = keepsSubject(crop, subject);
  const movable = format.ratio !== null || zoom > 1;
  const set = (change: Parameters<V4Engine['setFraming']>[2]) => engine.setFraming(photo.id, format.id, change);
  return (
    <figure className="v4-card" style={{ margin: 0 }}>
      <div className="shape" style={{ width, height }} role="img"
        aria-label={`${format.label} framing preview${panels > 1 ? `, split into ${panels}` : ''}. Drag to move the framing.`}
        onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, fx: crop.x + crop.w / 2, fy: crop.y + crop.h / 2 }; }}
        onPointerMove={(e) => {
          if (!drag.current || !movable) return;
          const fx = drag.current.fx - (e.clientX - drag.current.x) / imgW, fy = drag.current.fy - (e.clientY - drag.current.y) / imgH;
          set({ x: Math.min(1, Math.max(0, fx)), y: Math.min(1, Math.max(0, fy)) });
        }}
        onPointerUp={() => { drag.current = null; }}
        onDoubleClick={() => set(null)}>
        <img className="photo" src={url} alt="" style={{ width: imgW, height: imgH, left: -crop.x * imgW, top: -crop.y * imgH }} draggable={false} />
        {Array.from({ length: panels - 1 }, (_, i) => <span key={i} className="cut" style={{ left: `${((i + 1) * 100) / panels}%` }} aria-hidden="true" />)}
      </div>
      <figcaption className="cap">
        <b>{format.label}{panels > 1 ? ` × ${panels}` : ''}</b>
        <span className="muted">{format.use}</span>
        {keeps === false && <span>! Cuts the subject</span>}
        <span className="v4-card-tools">
          <label>Zoom <input type="range" min={1} max={MAX_ZOOM} step={0.05} value={zoom} aria-label={`${format.label} zoom`}
            onChange={(e) => set({ zoom: Number(e.currentTarget.value) })} /></label>
          {format.ratio !== null && (
            <label>Split <select value={panels} aria-label={`${format.label} split into panels`} onChange={(e) => set({ panels: Number(e.currentTarget.value) })}>
              {Array.from({ length: MAX_PANELS }, (_, i) => <option key={i} value={i + 1}>{i === 0 ? 'No' : `${i + 1} panels`}</option>)}
            </select></label>
          )}
          {own && <button type="button" className="btn quiet" onClick={() => set(null)}>Reset</button>}
        </span>
      </figcaption>
    </figure>
  );
}

function Framed({ photo, url }: { photo: Photo; url: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [title, setTitle] = useState('');
  const [withDetails, setWithDetails] = useState(true);
  const details = detailsLine(photo.exif);
  useEffect(() => {
    const image = new Image();
    image.onload = () => {
      const c = canvas.current; if (!c) return;
      const w = image.naturalWidth, h = image.naturalHeight;
      const border = Math.round(Math.max(w, h) * 0.03);
      const band = title || (withDetails && details) ? Math.round(Math.max(w, h) * 0.075) : 0;
      c.width = w + border * 2; c.height = h + border * 2 + band;
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(image, border, border);
      const size = Math.max(14, Math.round(band * 0.3));
      g.textAlign = 'center'; g.textBaseline = 'middle';
      const y = border + h + band / 2 + border / 2;
      if (title) { g.fillStyle = '#1d1c1a'; g.font = `700 ${size}px "Plus Jakarta Sans", system-ui, sans-serif`; g.fillText(title, c.width / 2, withDetails && details ? y - size * 0.6 : y); }
      if (withDetails && details) { g.fillStyle = '#5d5a53'; g.font = `400 ${Math.round(size * 0.75)}px "Plus Jakarta Sans", system-ui, sans-serif`; g.fillText(details, c.width / 2, title ? y + size * 0.6 : y); }
    };
    image.src = url;
  }, [url, title, withDetails, details]);
  const save = () => canvas.current?.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `${photo.name.replace(/\.[^.]+$/, '')}-framed.jpg`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }, 'image/jpeg', 0.92);
  return (
    <section className="v4-panel" aria-labelledby="v4-framed" data-testid="v4-framed">
      <h2 id="v4-framed">Framed copy with details</h2>
      <p className="small muted">White border, an optional title you type, and the camera settings read from the file. Review size (long edge up to 2,048 px), for sharing.</p>
      <label className="v4-row small">Title <input type="text" value={title} maxLength={80} placeholder="For example: Red kite, Gigrin" onChange={(e) => setTitle(e.currentTarget.value)} /></label>
      <label className="v4-check small"><input type="checkbox" checked={withDetails} onChange={(e) => setWithDetails(e.currentTarget.checked)} />{details ? details : 'No camera settings in this file'}</label>
      <canvas ref={canvas} className="v4-framed photo" aria-label="Preview of the framed copy" />
      <div><button type="button" className="btn" onClick={save}>Save framed copy</button></div>
    </section>
  );
}

export function ExportScreen({ engine, opened, onOpened }: { engine: V4Engine; opened: string | null; onOpened: (id: string) => void }) {
  useSnapshot(engine);
  const photos = editList(engine, opened);
  const index = Math.max(0, photos.findIndex((p) => p.id === opened));
  const setIndex = (i: number) => { const p = photos[i]; if (p) onOpened(p.id); };
  const [scope, setScope] = useState<'one' | 'all'>(opened ? 'one' : 'all');
  const [quality, setQuality] = useState(92);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const abort = useRef<AbortController | null>(null);
  const photo = photos[Math.min(index, photos.length - 1)] ?? null;
  const formats = photo ? engine.formatsFor(photo.id) : [...DEFAULT_FORMATS];
  const setFormats = (list: FormatId[]) => { if (photo) engine.setFormatsFor(photo.id, list); };
  const targets = scope === 'one' && photo ? [photo] : photos;
  const fileCount = targets.reduce((n, p) => n + engine.filesFor(p.id), 0);
  const view = photo ? engine.edit(photo.id) : null;
  useEffect(() => { if (photo) void engine.openEdit(photo.id); }, [engine, photo?.id]);
  useEffect(() => () => abort.current?.abort(), []);
  const placement = placeJob({ kind: 'export', photos: fileCount, cloud: NO_CLOUD });

  const start = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setRunning(true);
    for (const p of targets) await engine.openEdit(p.id);
    const result = await engine.exportFormats(targets.map((p) => p.id), null, quality / 100, setProgress, controller.signal);
    setProgress(result);
    setRunning(false);
  };

  if (!photo || !view) return <main className="v4-main"><section className="v4-add"><p>Nothing to export yet.</p></section></main>;
  const size = view.pixels ?? { width: 3, height: 2 };
  const fullSize = (f: Format) => {
    const base = view.full ?? size;
    const own = engine.framing(photo.id)[f.id];
    const panels = f.ratio === null ? 1 : own?.panels ?? 1;
    const crop = formatCrop(f, base.width, base.height, null, { zoom: own?.zoom, panels });
    if (!view.full) return f.ratio === null ? 'full size' : `${Math.round(crop.w * 100)}% × ${Math.round(crop.h * 100)}% of full size`;
    const px = formatPixels({ ...crop, w: crop.w / panels }, view.full.width, view.full.height);
    return `${panels > 1 ? `${panels} × ` : ''}${px.width.toLocaleString('en-GB')} × ${px.height.toLocaleString('en-GB')} px`;
  };

  return (
    <>
      <main className="v4-main">
        <div className="v4-export">
          <section className="v4-stage" aria-labelledby="v4-board-title">
            <div className="v4-row">
              <h2 id="v4-board-title" className="grow">Formats, side by side</h2>
              <button type="button" className="btn quiet" disabled={index === 0} onClick={() => setIndex(index - 1)}>← Previous photo</button>
              <span className="muted small">{index + 1} of {photos.length}</span>
              <button type="button" className="btn quiet" disabled={index >= photos.length - 1} onClick={() => setIndex(index + 1)}>Next photo →</button>
            </div>
            <div className="v4-board" data-testid="v4-board">
              {view.afterUrl
                ? FORMATS.filter((f) => formats.includes(f.id)).map((f) => <FormatCard key={f.id} engine={engine} photo={photo} format={f} url={view.afterUrl!} size={size} />)
                : <p className="muted">Preparing the photo.</p>}
            </div>
            <p className="small muted">Drag to move. Zoom to crop. Split makes a carousel.</p>
            {view.afterUrl && <Framed photo={photo} url={view.afterUrl} />}
          </section>
          <aside className="v4-stage">
            <section className="v4-panel" aria-labelledby="v4-which">
              <h2 id="v4-which">Formats for this photo</h2>
              <div className="v4-checks">
                {FORMATS.map((f) => (
                  <label key={f.id}><input type="checkbox" checked={formats.includes(f.id)} onChange={(e) => setFormats(e.currentTarget.checked ? [...formats, f.id] : formats.filter((x) => x !== f.id))} />{f.label}</label>
                ))}
              </div>
              <ul className="v4-list small muted">{FORMATS.filter((f) => formats.includes(f.id)).map((f) => <li key={f.id}>{f.label}: {fullSize(f)}, JPEG</li>)}</ul>
              <label className="v4-slider small">
                <span className="head"><span>JPEG quality</span><span>{quality}%</span></span>
                <input type="range" min={60} max={100} value={quality} onChange={(e) => setQuality(Number(e.currentTarget.value))} />
              </label>
              <p className="small muted">Never downsized. Originals are not changed. Each file is saved to your Downloads folder.</p>
            </section>
            <fieldset className="v4-panel hide-in-focus" data-testid="v4-place" style={{ margin: 0 }}>
              <legend className="sr">Where this runs</legend>
              <h2>Where this runs</h2>
              <label className="v4-check"><input type="radio" name="place" checked readOnly />This computer (works offline)</label>
              <label className="v4-check"><input type="radio" name="place" disabled />InFlight cloud{placement.cloudWouldHelp ? ' (likely quicker for this many files)' : ''}</label>
              <p className="small muted">{placement.cloudNote}</p>
            </fieldset>
            {progress && (
              <section className="v4-panel" aria-live="polite">
                <h2>Progress</h2>
                <p>{running ? `Saved ${progress.done} of ${progress.total}${progress.current ? `. Now: ${progress.current}` : ''}.` : `Done: ${progress.done - progress.failed.length} of ${progress.total} saved.`}</p>
                <div className="v4-progress" aria-hidden="true"><span style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} /></div>
                {progress.failed.length > 0 && <p>{progress.failed.length} could not be saved.</p>}
                {running && <button type="button" className="btn" onClick={() => abort.current?.abort()}>Stop after this file</button>}
              </section>
            )}
          </aside>
        </div>
      </main>
      <footer className="v4-foot">
        <fieldset className="v4-seg" aria-label="Which photos">
          <legend className="sr">Which photos</legend>
          <label className={scope === 'one' ? 'on' : undefined}><input type="radio" name="v4-scope" checked={scope === 'one'} onChange={() => setScope('one')} />This photo</label>
          <label className={scope === 'all' ? 'on' : undefined}><input type="radio" name="v4-scope" checked={scope === 'all'} onChange={() => setScope('all')} />All {photos.length}</label>
        </fieldset>
        <span className="grow v4-status">{fileCount} file{fileCount === 1 ? '' : 's'}, full size</span>
        <button type="button" className="btn main" disabled={running || fileCount === 0} onClick={() => void start()} data-testid="v4-export-go">Export {fileCount} file{fileCount === 1 ? '' : 's'}</button>
      </footer>
    </>
  );
}
