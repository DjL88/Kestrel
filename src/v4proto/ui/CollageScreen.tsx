/**
 * Collage, on Share: pick photos, a layout and a page (social or print), see it live, save every page full size.
 * Uses the same collage engine as V2 (layouts, windows, print resolution), with each photo developed with its edit.
 * Print pages are drawn at 300 ppi and tagged so they print at the paper size.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { V4Engine } from '../engine/engine';
import type { Photo } from '../engine/types';
import { COLLAGE_FORMATS, collageFormatAspect, collageShapes, newCollagePage, type CollageDocument, type CollageFormat, type CollageTemplate } from '../../core/collage';
import { renderCollagePage, type CollageImage } from '../../core/collagePageRender';
import { setJpegDensity } from '../engine/jpegDensity';

const LAYOUTS: { id: CollageTemplate; label: string }[] = [
  { id: 'triptych', label: 'Three' }, { id: 'grid', label: 'Grid' }, { id: 'hero', label: 'Hero' }, { id: 'editorial', label: 'Editorial' },
  { id: 'diagonal', label: 'Diagonal' }, { id: 'panorama', label: 'Panorama' }, { id: 'scattered', label: 'Scattered' },
];
const PAGES: { id: CollageFormat; label: string }[] = [
  { id: 'portrait', label: '4:5' }, { id: 'square', label: 'Square' }, { id: 'story', label: 'Story' }, { id: 'landscape', label: '16:9' },
  { id: 'a4-portrait', label: 'A4' }, { id: 'a4-landscape', label: 'A4 wide' }, { id: 'a5-portrait', label: 'A5' }, { id: '12x12-album', label: 'Album 12×12' },
];

/** The collage as a document: the chosen photos in order, as many pages as the layout needs. */
export function buildCollage(ids: readonly string[], format: CollageFormat, template: CollageTemplate, background: string, caption: string): CollageDocument {
  const size = collageShapes(template, collageFormatAspect(format)).length;
  const chunks = ids.length ? Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => ids.slice(i * size, (i + 1) * size)) : [[]];
  const pages = chunks.map((chunk, i) => ({
    ...newCollagePage(template, chunk, collageFormatAspect(format)),
    background, captionColour: background === '#ffffff' ? '#202020' : '#f1ede6', caption: i === 0 ? caption : '',
  }));
  return { version: 1, format, pages, activePageId: pages[0].id };
}

const loadUrl = (url: string): Promise<CollageImage> => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve({ image, width: image.naturalWidth, height: image.naturalHeight });
  image.onerror = () => reject(new Error('Could not load the photo.'));
  image.src = url;
});

export function CollageScreen({ engine, photos }: { engine: V4Engine; photos: Photo[] }) {
  const [ids, setIds] = useState<string[]>(() => photos.slice(0, 3).map((p) => p.id));
  const [format, setFormat] = useState<CollageFormat>('portrait');
  const [template, setTemplate] = useState<CollageTemplate>('triptych');
  const [dark, setDark] = useState(false);
  const [caption, setCaption] = useState('');
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const doc = useMemo(() => buildCollage(ids, format, template, dark ? '#0c0e13' : '#ffffff', caption), [ids, format, template, dark, caption]);
  const shown = Math.min(page, doc.pages.length - 1);
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const print = COLLAGE_FORMATS[format].unit === 'mm';

  useEffect(() => {
    let live = true;
    const thumbs = (id: string) => { const p = byId.get(id); const url = engine.edit(id).afterUrl ?? p?.thumbUrl; return url ? loadUrl(url) : Promise.reject(new Error('No preview yet.')); };
    void renderCollagePage(doc, doc.pages[shown], thumbs).then((full) => {
      const c = preview.current; if (!live || !c) return;
      const scale = Math.min(1, 900 / Math.max(full.width, full.height));
      c.width = Math.round(full.width * scale); c.height = Math.round(full.height * scale);
      const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(full, 0, 0, c.width, c.height);
    }).catch(() => { /* a photo still reading: the next change redraws */ });
    return () => { live = false; };
  }, [doc, shown, byId, engine]);

  const toggle = (id: string) => setIds((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  const save = async () => {
    const job = engine.startJob(`Collage, ${doc.pages.length} page${doc.pages.length === 1 ? '' : 's'}`, doc.pages.length);
    try {
      for (const [i, p] of doc.pages.entries()) {
        setBusy(`Page ${i + 1} of ${doc.pages.length}`); job.now(`Page ${i + 1}`);
        try {
          const canvas = await renderCollagePage(doc, p, async (id, need) => {
            const long = need ? Math.ceil(Math.max(need.width, need.height) * need.zoom * 1.15) : null;
            const blob = await engine.developed(id, long);
            const bitmap = await createImageBitmap(blob);
            return { image: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
          }, false, { acceptLowResolution: true });
          const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode.'))), 'image/jpeg', 0.92));
          const out = print ? new Blob([setJpegDensity(new Uint8Array(await blob.arrayBuffer()), 300) as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }) : blob;
          engine.saveFile(out, `inflight-collage${doc.pages.length > 1 ? `-${i + 1}of${doc.pages.length}` : ''}.jpg`);
          job.done();
        } catch (error) { job.done({ id: p.id, message: error instanceof Error ? error.message : 'Could not save.' }); }
        await new Promise((r) => setTimeout(r, 350));
      }
      job.finish();
    } finally { setBusy(null); }
  };

  return (
    <div className="if-collage">
      <section className="v4-stage if-collage-stage" aria-label="Collage preview">
        <canvas ref={preview} className="if-collage-preview photo" aria-label={`Collage page ${shown + 1} of ${doc.pages.length}`} data-testid="v4-collage-preview" />
        {doc.pages.length > 1 && (
          <div className="v4-row">
            <button type="button" className="btn quiet" disabled={shown === 0} onClick={() => setPage(shown - 1)}>← Page</button>
            <span className="muted small">{shown + 1} of {doc.pages.length}</span>
            <button type="button" className="btn quiet" disabled={shown >= doc.pages.length - 1} onClick={() => setPage(shown + 1)}>Page →</button>
          </div>
        )}
      </section>
      <aside className="v4-stage">
        <section className="v4-panel if-details">
          <h2>Photos <span className="muted">{ids.length}</span></h2>
          <ol className="if-picks" aria-label="Photos in the collage">
            {photos.map((p) => {
              const n = ids.indexOf(p.id);
              return (
                <li key={p.id}><button type="button" aria-pressed={n >= 0} onClick={() => toggle(p.id)} aria-label={`${p.name}${n >= 0 ? `, number ${n + 1}` : ''}`}>
                  {p.thumbUrl && <img src={p.thumbUrl} alt="" />}{n >= 0 && <span className="n">{n + 1}</span>}
                </button></li>
              );
            })}
          </ol>
          <h2>Layout</h2>
          <div className="if-chips" role="group" aria-label="Layout">{LAYOUTS.map((l) => <button key={l.id} type="button" className="chip" aria-pressed={template === l.id} onClick={() => { setTemplate(l.id); setPage(0); }}>{l.label}</button>)}</div>
          <h2>Page</h2>
          <div className="if-chips" role="group" aria-label="Page">{PAGES.map((f) => <button key={f.id} type="button" className="chip" aria-pressed={format === f.id} onClick={() => setFormat(f.id)}>{f.label}</button>)}</div>
          <div className="v4-seg" role="group" aria-label="Background">
            <button type="button" aria-pressed={!dark} onClick={() => setDark(false)}>White</button>
            <button type="button" aria-pressed={dark} onClick={() => setDark(true)}>Black</button>
          </div>
          <label className="if-field">Caption<input type="text" value={caption} maxLength={120} placeholder="Optional" onChange={(e) => setCaption(e.currentTarget.value)} /></label>
          <p className="small muted">{print ? `${COLLAGE_FORMATS[format].label.split(' · ')[1]} at 300 ppi, ready to print.` : `${COLLAGE_FORMATS[format].label.split(' · ')[1]} px.`} Each photo with its edit.</p>
          <button type="button" className="btn main" disabled={ids.length === 0 || busy !== null} onClick={() => void save()} data-testid="v4-collage-save">
            {busy ?? `Save ${doc.pages.length} page${doc.pages.length === 1 ? '' : 's'}`}
          </button>
        </section>
      </aside>
    </div>
  );
}
