/**
 * Export: every format side by side on one board (as shot, 4:5, square, 9:16 and more), each framed around the
 * subject; drag inside a format to move its framing, double-click to reset it. Details (title, live camera settings,
 * your mark) go on the exports themselves, previewed exactly as drawn. One main button: export the chosen photos in the chosen formats, full size.
 */
import { useEffect, useRef, useState } from 'react';
import type { V4Engine } from '../engine/engine';
import { FORMATS, DEFAULT_FORMATS, MAX_PANELS, MAX_ZOOM, formatCrop, formatPixels, keepsSubject, printPpi, printWords, type Format, type FormatId } from '../engine/formats';
import { placeJob, type CloudState } from '../engine/placement';
import type { ExportProgress, Photo } from '../engine/types';
import { TOKENS, detailsText, overlayPlan, tokenValues, type DetailsStyle } from '../advice/overlay';
import { drawDetails } from '../advice/overlayDraw';
import { editList, useSnapshot } from './App';
import { CollageScreen } from './CollageScreen';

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

/** Where a format crops this photo (normalised), the same rule the export uses. */
function cropFor(engine: V4Engine, photo: Photo, format: Format, size: { width: number; height: number }) {
  const subject = photo.measures?.subject.known ? photo.measures.subject.value : null;
  const own = engine.framing(photo.id)[format.id];
  const focus = own?.x !== undefined && own.y !== undefined ? { x: own.x, y: own.y } : (subject ? { x: subject.x + subject.w / 2, y: subject.y + subject.h / 2 } : null);
  const panels = format.ratio === null ? 1 : own?.panels ?? 1;
  const crop = formatCrop(format, size.width, size.height, focus, { zoom: own?.zoom ?? 1, panels });
  // A carousel's details go on its last panel, so the preview shows that one.
  return panels > 1 ? { ...crop, x: crop.x + (crop.w * (panels - 1)) / panels, w: crop.w / panels } : crop;
}

/** Details on exports: one style for the shoot, a title per photo, live camera settings, your mark. */
function DetailsPanel({ engine, photo, url, formats }: { engine: V4Engine; photo: Photo; url: string; formats: Format[] }) {
  const style = engine.details();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [which, setWhich] = useState<FormatId | null>(null);
  const format = formats.find((f) => f.id === which) ?? formats[0] ?? FORMATS[0];
  const title = engine.titleOf(photo.id);
  const values = tokenValues(photo.exif);
  const line = detailsText(photo.exif, style.tokens);
  useEffect(() => {
    const image = new Image();
    image.onload = () => {
      const c = canvas.current; if (!c) return;
      const crop = cropFor(engine, photo, format, { width: image.naturalWidth, height: image.naturalHeight });
      const sw = crop.w * image.naturalWidth, sh = crop.h * image.naturalHeight;
      const scale = Math.min(1, 900 / Math.max(sw, sh));
      c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
      const g = c.getContext('2d')!;
      const rect = { sx: crop.x * image.naturalWidth, sy: crop.y * image.naturalHeight, sw, sh };
      if (style.on) drawDetails(g, image, rect, overlayPlan(c.width, c.height, style, { title, line }));
      else g.drawImage(image, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, c.width, c.height);
    };
    image.src = url;
  });
  const set = (change: Partial<DetailsStyle>) => engine.setDetails(change);
  return (
    <section className="v4-panel if-details" aria-labelledby="v4-details" data-testid="v4-details">
      <div className="v4-row">
        <h2 id="v4-details" className="grow">Details on photo</h2>
        <label className="if-switch"><input type="checkbox" role="switch" checked={style.on} onChange={(e) => set({ on: e.currentTarget.checked })} data-testid="v4-details-on" /><span className="sr">Details on exports</span></label>
      </div>
      <canvas ref={canvas} className="if-details-preview photo" aria-label={`Preview: ${format.label}`} />
      {formats.length > 1 && (
        <div className="if-chips" role="group" aria-label="Preview format">
          {formats.map((f) => <button key={f.id} type="button" className="chip" aria-pressed={f.id === format.id} onClick={() => setWhich(f.id)}>{f.label}</button>)}
        </div>
      )}
      {style.on && (
        <>
          <label className="if-field">Title<input type="text" value={title} maxLength={80} placeholder="This photo" onChange={(e) => engine.setTitle(photo.id, e.currentTarget.value)} data-testid="v4-title" /></label>
          <div className="if-chips tokens" role="group" aria-label="Camera details">
            {TOKENS.map((t) => {
              const on = style.tokens.includes(t.id), value = values[t.id];
              return (
                <button key={t.id} type="button" className="chip" aria-pressed={on} title={value ? undefined : 'Not in this file'}
                  onClick={() => set({ tokens: on ? style.tokens.filter((x) => x !== t.id) : [...style.tokens, t.id] })} data-testid={`v4-token-${t.id}`}>
                  {value ?? <span className="muted">{t.label} ?</span>}
                </button>
              );
            })}
          </div>
          <label className="if-field">Your mark<input type="text" value={style.mark} maxLength={60} placeholder="© Your name" onChange={(e) => set({ mark: e.currentTarget.value })} data-testid="v4-mark" /></label>
          <div className="v4-seg" role="group" aria-label="Style">
            <button type="button" aria-pressed={style.place === 'frame' && style.frame === 'white'} onClick={() => set({ place: 'frame', frame: 'white' })}>White frame</button>
            <button type="button" aria-pressed={style.place === 'frame' && style.frame === 'black'} onClick={() => set({ place: 'frame', frame: 'black' })}>Black frame</button>
            <button type="button" aria-pressed={style.place === 'corner'} onClick={() => set({ place: 'corner' })}>On photo</button>
          </div>
          <p className="small muted">For every export of this shoot. Camera names tidied; missing settings left out.</p>
        </>
      )}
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
  const [mode, setMode] = useState<'formats' | 'collage'>('formats');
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
  const tabs = (
    <div className="v4-seg if-modes" role="group" aria-label="Share as">
      <button type="button" aria-pressed={mode === 'formats'} onClick={() => setMode('formats')} data-testid="v4-mode-formats">Formats</button>
      <button type="button" aria-pressed={mode === 'collage'} onClick={() => setMode('collage')} data-testid="v4-mode-collage">Collage</button>
    </div>
  );
  if (mode === 'collage') {
    const all = engine.snapshot().photos.filter((p) => p.state === 'ready' && p.decision !== 'skip');
    const order = [...photos, ...all.filter((p) => !photos.some((q) => q.id === p.id))];
    return <main className="v4-main if-share">{tabs}<CollageScreen engine={engine} photos={order} /></main>;
  }
  const size = view.pixels ?? { width: 3, height: 2 };
  const fullSize = (f: Format) => {
    const base = view.full ?? size;
    const own = engine.framing(photo.id)[f.id];
    const panels = f.ratio === null ? 1 : own?.panels ?? 1;
    const crop = formatCrop(f, base.width, base.height, null, { zoom: own?.zoom, panels });
    if (!view.full) return f.ratio === null ? 'full size' : `${Math.round(crop.w * 100)}% × ${Math.round(crop.h * 100)}% of full size`;
    const px = formatPixels({ ...crop, w: crop.w / panels }, view.full.width, view.full.height);
    const ppi = printPpi(f, px);
    const print = ppi === null ? '' : `, ${ppi} ppi, ${printWords(ppi).text}`;
    return `${panels > 1 ? `${panels} × ` : ''}${px.width.toLocaleString('en-GB')} × ${px.height.toLocaleString('en-GB')} px${print}`;
  };

  return (
    <>
      <main className="v4-main">
        <div className="v4-export">
          <section className="v4-stage" aria-labelledby="v4-board-title">
            <div className="v4-row">
              <h2 id="v4-board-title" className="sr">Formats, side by side</h2>
              <span className="grow">{tabs}</span>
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
          </section>
          <aside className="v4-stage">
            {view.afterUrl && <DetailsPanel engine={engine} photo={photo} url={view.afterUrl} formats={FORMATS.filter((f) => formats.includes(f.id))} />}
            <section className="v4-panel" aria-labelledby="v4-which">
              <h2 id="v4-which">Formats for this photo</h2>
              {([['Screen and social', false], ['Print', true]] as const).map(([group, paper]) => (
                <div key={group} className="v4-checks" role="group" aria-label={group}>
                  <span className="small muted if-group">{group}</span>
                  {FORMATS.filter((f) => Boolean(f.paper) === paper).map((f) => (
                    <label key={f.id}><input type="checkbox" checked={formats.includes(f.id)} onChange={(e) => setFormats(e.currentTarget.checked ? [...formats, f.id] : formats.filter((x) => x !== f.id))} />{f.label}</label>
                  ))}
                </div>
              ))}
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
