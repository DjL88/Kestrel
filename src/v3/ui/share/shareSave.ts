/**
 * Share (P7): saving. Two routes, both full size and never enlarged, originals only ever read:
 *
 * 1. The engine's export job (`engine.startExport`) makes each photo's clean "Your frame" file (JPEG or 16-bit TIFF,
 *    exact 16-bit develop). It shows in the Jobs bar and keeps running when the person leaves Share.
 * 2. Every other file (other shapes, borders, overlays, carousel panels, collage pages) is drawn by the SAME code as
 *    the preview (shareDraw.ts) from the engine's full-size exact develop (`engine.detailTiles` of the base frame), and
 *    saved as JPEG. LOCAL ADAPTER: the engine contract has no way to carry shapes, borders or overlays yet; when P1
 *    adds one (see the P7 report), route 2 moves into the export job and shows in the Jobs bar too. Until then route 2
 *    stops when the person leaves Share (ShareScreen aborts it), so no save runs unseen.
 *    Files too large for this browser's canvas are refused with a reason (msgShareTooLarge), never shrunk; a collage
 *    with a photo that would be enlarged is not saved (msgShareEnlarged).
 */
import { collagePage, type CollageDocument } from '../../../core/collage';
import { maxCanvasPixels } from '../../../core/exportLimits';
import { encodeCollagePage, renderCollagePage, type CollageImage } from '../../../core/collagePageRender';
import type { CarouselPlan } from '../../../core/carouselSplit';
import { finishOf, photoShare, type ShareDoc } from '../../../core/shareDoc';
import { shareFileName, type ShareShape } from '../../../core/shareShapes';
import { PAGE_FORMAT, type SharePage } from '../../../core/shareCollage';
import type { V3Engine, V3ExportFormat, V3Photo } from '../../contract';
import { downloadBlob, pause, DOWNLOAD_GAP_MS } from '../../engine/export';
import { basePixelRect, isEngineFile, layoutShape, photoBase, photoFacts, photoOutputs, type PhotoBase } from '../sharePlan';
import { say } from '../text';
import { colourOf, drawShape, loadImage, type DrawSource } from './shareDraw';

/** `inJob`: files the engine's export job is making (its progress is in the Jobs bar). */
export interface SaveProgress { done: number; total: number; saved: number; inJob: number; failed: { name: string; reason: string }[]; jobId: string | null }

/** The largest canvas this browser can draw (iOS and iPadOS Safari stop near 16.7 MP); larger files are refused, never shrunk. */
function canvasLimit(): number {
  return maxCanvasPixels({ userAgent: navigator.userAgent, platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints });
}

/** The full-size exact picture of a photo's base frame, or the reason it cannot be had. */
async function fullSource(engine: V3Engine, photo: V3Photo): Promise<{ source: DrawSource & { image: ImageBitmap }; base: PhotoBase } | { reason: string }> {
  const base = photoBase(photo);
  if (base.turned) return { reason: 'msgShareTurned' };
  const rect = basePixelRect(base);
  if (!rect) return { reason: 'msgShareNeedsEdit' };
  if (rect.width * rect.height > canvasLimit()) return { reason: 'msgShareTooLarge' };
  const tiles = await engine.detailTiles(photo.id, [rect]);
  const tile = tiles[0];
  if (!tile) return { reason: 'msgShareNeedsEdit' };
  return { source: { image: tile.bitmap, width: tile.bitmap.width, height: tile.bitmap.height, rect: base.rect }, base };
}

async function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', Math.min(1, Math.max(0.5, quality / 100))));
  if (!blob || !blob.size) throw new Error('msgShareCouldNotDraw');
  return blob;
}

function canvasOf(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  if (width * height > canvasLimit()) throw new Error('msgShareTooLarge');
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('msgShareCouldNotDraw');
  return [canvas, ctx];
}

const release = (canvas: HTMLCanvasElement) => { canvas.width = 0; canvas.height = 0; };

/** How many files a save makes. */
export function countFiles(doc: ShareDoc, photos: readonly V3Photo[], overlayCopy: boolean): number {
  return photoOutputs(doc, photos, overlayCopy).length;
}

/** Save every ticked shape of these photos. */
export async function saveShapes(
  engine: V3Engine, photos: readonly V3Photo[], doc: ShareDoc, options: { file: V3ExportFormat; quality: number; overlayCopy: boolean },
  onProgress: (p: SaveProgress) => void, signal: AbortSignal,
): Promise<SaveProgress> {
  const outputs = photoOutputs(doc, photos, options.overlayCopy);
  const progress: SaveProgress = { done: 0, total: outputs.length, saved: 0, inJob: 0, failed: [], jobId: null };
  const tell = () => onProgress({ ...progress, failed: [...progress.failed] });
  const used = new Set<string>();
  const byId = new Map(photos.map((p) => [p.id, p]));

  // Route 1: the engine job for each clean Your frame.
  const engineIds = [...new Set(outputs.filter((o) => isEngineFile(o.shape, photoShare(doc, o.photoId), o.overlay)).map((o) => o.photoId))];
  if (engineIds.length) {
    progress.jobId = engine.startExport({
      photoIds: engineIds, format: options.file, longEdge: null, quality: options.quality / 100, formats: ['full'],
      name: say('shareJobName', { count: engineIds.length }),
    });
    progress.done += engineIds.length;
    progress.inJob = engineIds.length;
    tell();
  }

  // Route 2: everything else, drawn as the preview is, from the full-size develop.
  const rest = outputs.filter((o) => !isEngineFile(o.shape, photoShare(doc, o.photoId), o.overlay));
  const perPhoto = new Map<string, typeof rest>();
  for (const o of rest) perPhoto.set(o.photoId, [...(perPhoto.get(o.photoId) ?? []), o]);
  for (const [id, list] of perPhoto) {
    const photo = byId.get(id);
    if (!photo) continue;
    if (signal.aborted) break;
    const got = await fullSource(engine, photo);
    if (signal.aborted) { if (!('reason' in got)) got.source.image.close(); break; }
    if ('reason' in got) {
      for (const _ of list) { progress.failed.push({ name: photo.name, reason: got.reason }); progress.done += 1; }
      tell();
      continue;
    }
    const { source, base } = got;
    const share = photoShare(doc, id);
    const facts = photoFacts(photo);
    const colour = colourOf(source.image, source.width, source.height);
    try {
      for (const out of list) {
        if (signal.aborted) break;
        const finish = finishOf(share, out.shape.id);
        try {
          const layout = layoutShape(out.shape, base, share.overrides[out.shape.id], finish);
          if (!layout) throw new Error('msgShareCouldNotDraw');
          const own = out.overlay && finish.watermark.kind === 'image' && finish.watermark.imageData ? await loadImage(finish.watermark.imageData) : null;
          const [canvas, ctx] = canvasOf(layout.output.width, layout.output.height);
          drawShape(ctx, source, base, layout, finish, facts, out.overlay, colour, 1, own);
          const blob = await encode(canvas, options.quality);
          release(canvas);
          downloadBlob(blob, shareFileName(photo.name, out.shape, layout.plan.aspect, out.overlay, 'jpg', used));
          progress.saved += 1;
          await pause(DOWNLOAD_GAP_MS);
        } catch (error) {
          progress.failed.push({ name: photo.name, reason: error instanceof Error && /^msg/.test(error.message) ? error.message : 'msgShareCouldNotDraw' });
        }
        progress.done += 1;
        tell();
      }
    } finally {
      source.image.close();
      engine.cancelDetail(id);
    }
  }
  tell();
  return progress;
}

/** Save a carousel: one wide photo cut into panels, or several photos each framed in the panel's shape. */
export async function saveCarousel(
  engine: V3Engine, panels: { photo: V3Photo; cut: (base: PhotoBase) => { x: number; y: number; width: number; height: number } | null }[], quality: number,
  onProgress: (p: SaveProgress) => void, signal: AbortSignal,
): Promise<SaveProgress> {
  const progress: SaveProgress = { done: 0, total: panels.length, saved: 0, inJob: 0, failed: [], jobId: null };
  const tell = () => onProgress({ ...progress, failed: [...progress.failed] });
  const used = new Set<string>();
  let held: { id: string; got: Awaited<ReturnType<typeof fullSource>> } | null = null;
  try {
    for (let index = 0; index < panels.length; index += 1) {
      if (signal.aborted) break;
      const { photo, cut } = panels[index];
      if (!held || held.id !== photo.id) {
        if (held && !('reason' in held.got)) { held.got.source.image.close(); engine.cancelDetail(held.id); }
        held = { id: photo.id, got: await fullSource(engine, photo) };
      }
      if (signal.aborted) break;
      const got = held.got;
      if ('reason' in got) { progress.failed.push({ name: photo.name, reason: got.reason }); progress.done += 1; tell(); continue; }
      try {
        // The cut is in pixels of the base frame; the full-size source is exactly the base frame.
        const r = cut(got.base);
        if (!r) throw new Error('msgShareCouldNotDraw');
        const sx = got.source.width / got.base.width, sy = got.source.height / got.base.height;
        const [canvas, ctx] = canvasOf(r.width, r.height);
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(got.source.image, r.x * sx, r.y * sy, r.width * sx, r.height * sy, 0, 0, r.width, r.height);
        const blob = await encode(canvas, quality);
        release(canvas);
        const dot = photo.name.lastIndexOf('.');
        const stem = (dot > 0 ? photo.name.slice(0, dot) : photo.name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_');
        let name = `${stem}-inflight-carousel-${index + 1}.jpg`;
        for (let n = 2; used.has(name); n += 1) name = `${stem}-inflight-carousel-${index + 1}-${n}.jpg`;
        used.add(name);
        downloadBlob(blob, name);
        progress.saved += 1;
        await pause(DOWNLOAD_GAP_MS);
      } catch {
        progress.failed.push({ name: photo.name, reason: 'msgShareCouldNotDraw' });
      }
      progress.done += 1;
      tell();
    }
  } finally {
    if (held && !('reason' in held.got)) { held.got.source.image.close(); engine.cancelDetail(held.id); }
  }
  return progress;
}

/** Save the collage's active page with V2's collage renderer (the same geometry as the preview). */
export async function saveCollage(
  engine: V3Engine, doc: CollageDocument, page: SharePage, photos: ReadonlyMap<string, V3Photo>, onProgress: (p: SaveProgress) => void,
): Promise<SaveProgress> {
  const progress: SaveProgress = { done: 0, total: 1, saved: 0, inJob: 0, failed: [], jobId: null };
  const load = async (id: string): Promise<CollageImage> => {
    const photo = photos.get(id);
    if (!photo) throw new Error('msgShareNeedsEdit');
    const got = await fullSource(engine, photo);
    if ('reason' in got) throw new Error(got.reason);
    return { image: got.source.image, width: got.source.width, height: got.source.height, release: () => { got.source.image.close(); engine.cancelDetail(id); } };
  };
  try {
    const format = PAGE_FORMAT[page];
    const output = format === 'a4-portrait' ? { kind: 'print' as const, dpi: 300 as const } : { kind: 'social' as const, scale: { kind: 'x2' as const } };
    // Never enlarged: a window with too few pixels for this page stops the save (the panel says how many, before).
    let enlarged = 0;
    const canvas = await renderCollagePage({ ...doc, format }, collagePage(doc), load, false, { output, onWindow: (drawn) => { if (drawn.low) enlarged += 1; } });
    if (enlarged > 0) { release(canvas); throw new Error('msgShareEnlarged'); }
    const blob = await encodeCollagePage(canvas, 'jpeg');
    release(canvas);
    downloadBlob(blob, `inflight-collage-${page}.jpg`);
    progress.saved = 1;
  } catch (error) {
    progress.failed.push({ name: say('collageSave', { page }), reason: error instanceof Error && /^msg/.test(error.message) ? error.message : 'msgShareCouldNotDraw' });
  }
  progress.done = 1;
  onProgress(progress);
  return progress;
}

export type { ShareShape, CarouselPlan };
