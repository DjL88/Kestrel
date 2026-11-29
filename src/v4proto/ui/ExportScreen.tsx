/**
 * Export: the full-size export (the shared V3 export: full-size JPEG, 2048 px JPEG or 16-bit TIFF, originals never
 * changed), where the job runs, and a framed share copy with the photo's details read from the file.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { V3Engine, V3Photo, V3Snapshot } from '../../v3/contract';
import { placeJob } from '../../core/jobPlacement';
import { detailsLine } from '../../core/photoDetails';
import { ExportScreen as SharedExport } from '../../v3/ui/ExportScreen';
import { picksInOrder } from '../../v3/ui/filters';
import { JobPlaceChoice, NO_CLOUD } from './JobPlaceChoice';

export function ExportScreen({ engine, snapshot }: { engine: V3Engine; snapshot: V3Snapshot }) {
  const picks = useMemo(() => picksInOrder(snapshot.photos), [snapshot.photos]);
  const megapixels = picks.reduce((sum, p) => sum + (p.edit.pixels ? (p.edit.pixels.width * p.edit.pixels.height) / 1e6 : 0), 0);
  const placement = placeJob({ kind: 'export', photos: picks.length, megapixels, cloud: NO_CLOUD });
  return (
    <div className="v4-export">
      <SharedExport engine={engine} snapshot={snapshot} />
      <div className="v4-export-extra">
        <JobPlaceChoice placement={placement} what={`Exporting up to ${picks.length === 1 ? '1 photo' : `${picks.length} photos`}`} />
        <ShareCard picks={picks.filter((p) => p.edit.afterUrl)} />
      </div>
    </div>
  );
}

type Shape = 'shot' | '4:5' | '1:1';

function ShareCard({ picks }: { picks: V3Photo[] }) {
  const [id, setId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [shape, setShape] = useState<Shape>('shot');
  const [showDetails, setShowDetails] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const photo = picks.find((p) => p.id === id) ?? picks[0] ?? null;
  const details = photo ? detailsLine(photo.exif) : '';

  useEffect(() => {
    const c = canvas.current;
    if (!c || !photo?.edit.afterUrl) return;
    const image = new Image();
    image.onload = () => {
      const w = image.naturalWidth, h = image.naturalHeight;
      const border = Math.round(Math.max(w, h) * 0.03);
      const textBand = (title || (showDetails && details)) ? Math.round(Math.max(w, h) * 0.07) : 0;
      let cw = w + border * 2, ch = h + border * 2 + textBand;
      if (shape === '4:5') { const target = cw / 0.8; if (target > ch) ch = Math.round(target); else cw = Math.round(ch * 0.8); }
      if (shape === '1:1') { cw = ch = Math.max(cw, ch); }
      c.width = cw; c.height = ch;
      const g = c.getContext('2d')!;
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, cw, ch);
      const x = Math.round((cw - w) / 2), y = Math.round((ch - textBand - h) / 2);
      g.drawImage(image, x, y);
      g.fillStyle = '#1d1d1b'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const size = Math.max(14, Math.round(textBand * 0.3));
      const base = y + h + textBand / 2;
      if (title) { g.font = `600 ${size}px "Plus Jakarta Sans", system-ui, sans-serif`; g.fillText(title, cw / 2, showDetails && details ? base - size * 0.6 : base); }
      if (showDetails && details) {
        g.fillStyle = '#55534d'; g.font = `400 ${Math.round(size * 0.75)}px Inter, system-ui, sans-serif`;
        g.fillText(details, cw / 2, title ? base + size * 0.6 : base);
      }
    };
    image.src = photo.edit.afterUrl;
  }, [photo, title, shape, showDetails, details]);

  if (!photo) return null;
  const save = () => canvas.current?.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = photo.name.replace(/\.[^.]+$/, '') + '-framed.jpg';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, 'image/jpeg', 0.92);

  return (
    <section className="v4-share" aria-labelledby="v4-share-title" data-testid="v4-share">
      <h2 id="v4-share-title" className="v3-small-heading">Framed copy with details</h2>
      <p className="v3-muted v3-small">A copy for sharing at review size (long edge up to 2,560 px), with a white border and the camera settings from the file. Use Export above for full size.</p>
      <label className="v4-inline"><span>Photo</span>
        <select value={photo.id} onChange={(e) => setId(e.currentTarget.value)}>
          {picks.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="v4-inline"><span>Title (optional)</span>
        <input type="text" value={title} maxLength={80} placeholder="For example: Puffin, Skomer" onChange={(e) => setTitle(e.currentTarget.value)} />
      </label>
      <label className="v4-inline"><span>Shape</span>
        <select value={shape} onChange={(e) => setShape(e.currentTarget.value as Shape)}>
          <option value="shot">As shot</option>
          <option value="4:5">4:5 (portrait posts)</option>
          <option value="1:1">Square</option>
        </select>
      </label>
      <label className="v3-check">
        <input type="checkbox" checked={showDetails} onChange={(e) => setShowDetails(e.currentTarget.checked)} />
        <span>Camera settings{details ? `: ${details}` : ' (none in this file)'}</span>
      </label>
      <canvas ref={canvas} className="v4-share-preview" aria-label="Preview of the framed copy" />
      <button type="button" className="v3-button" onClick={save}>Save framed copy</button>
    </section>
  );
}
