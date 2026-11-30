/**
 * Share (P7): saving. Two routes, both full size and never enlarged, originals only ever read:
 *
 * 1. The engine's export (`engine.exportPhotos`) makes each photo's clean "Your frame" file (JPEG or 16-bit TIFF,
 *    exact 16-bit develop).
 * 2. Every other file (other formats, borders, overlays, carousel panels, collage pages) is drawn by the SAME code as
 *    the preview (shareDraw.ts) from the engine's full-size exact develop (`engine.detailTiles` of the base frame), and
 *    saved as JPEG.
 *    A Formats save runs BOTH routes inside one engine job (`engine.startTask`, kind 'share'), so the Jobs bar and its
 *    receipt count every file of every chosen format ("3 files from 1 photo", one line per format), and the save keeps
 *    going when the person leaves Share. (Before, only route 1 was a job, so its receipt said "1 of 1" for one photo
 *    however many formats were saved, and route 2 stopped when the person left Share.)
 *    Files too large for this browser's canvas are refused with a reason (msgShareTooLarge), never shrunk; a collage
 *    with a photo that would be enlarged is not saved (msgShareEnlarged).
 */
import { collagePage, type CollageDocument } from '../../../core/collage';
import type { CollageBackground } from '../../../core/collageBackground';
import { writePhotobookPdf, type PhotobookFrame } from '../../../core/pdfPhotobook';
import { pdfCheck, pdfFrames, PDF_BLEED_MM, PDF_DPI, type PdfSize } from '../collageEdit';
import { maxCanvasPixels } from '../../../core/exportLimits';
import { encodeCollagePage, renderCollagePage, type CollageImage } from '../../../core/collagePageRender';
import type { CarouselPlan } from '../../../core/carouselSplit';
import { finishOf, photoShare, type ShareDoc, type ShareOutput } from '../../../core/shareDoc';
import { shareFileName, type ShareShape } from '../../../core/shareShapes';
import { PAGE_FORMAT, type SharePage } from '../../../core/shareCollage';
import type { V3Engine, V3ExportFormat, V3Photo } from '../../contract';
import { downloadBlob, pause, DOWNLOAD_GAP_MS } from '../../engine/export';
import { basePixelRect, isEngineFile, layoutShape, photoBase, photoFacts, photoOutputs, type PhotoBase } from '../sharePlan';
import { say } from '../text';
import { engineFilesSettled, filesFromPhotos, formatLines, tallyOutputs } from '../shareTally';
import { shapeName } from './FormatsCanvas';
import { colourOf, drawShape, loadImage, type DrawSource } from './shareDraw';

/** `inJob`: files the engine's export job is making (its progress is in the Jobs bar). `summary`: the words when it ends. */
export interface SaveProgress {
  done: number; total: number; saved: number; inJob: number; failed: { name: string; reason: string }[]; jobId: string | null; summary?: string;
}

/** The largest canvas this browser can draw (iOS and iPadOS Safari stop near 16.7 MP); larger files are refused, never shrunk. */
function canvasLimit(): number {
  return maxCanvasPixels({ userAgent: navigator.userAgent, platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints });
}

/** The full-size exact picture of a photo's base frame, or the reason it cannot be had. */
export async function fullSource(engine: V3Engine, photo: V3Photo): Promise<{ source: DrawSource & { image: ImageBitmap }; base: PhotoBase } | { reason: string }> {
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

/**
 * Save every ticked format of these photos, as ONE job in the Jobs bar (kind 'share'): N photos with M formats each make
 * N × M files (plus any "With overlay" copies), all counted in the job and listed by format in its receipt. Stopping
 * `signal` stops the job after the current file.
 */
export function saveShapes(
  engine: V3Engine, photos: readonly V3Photo[], doc: ShareDoc, options: { file: V3ExportFormat; quality: number; overlayCopy: boolean },
  onProgress: (p: SaveProgress) => void, signal: AbortSignal,
): Promise<SaveProgress> {
  const outputs = photoOutputs(doc, photos, options.overlayCopy);
  const planned = tallyOutputs(outputs, shapeName);
  const progress: SaveProgress = { done: 0, total: outputs.length, saved: 0, inJob: 0, failed: [], jobId: null };
  if (!outputs.length || signal.aborted) return Promise.resolve(progress);
  const made: ShareOutput[] = [];
  const failedIds: { id: string; name: string; message: string }[] = [];
  let report: (done: number, total: number) => void = () => undefined;
  const tell = () => { report(progress.done, progress.total); onProgress({ ...progress, failed: [...progress.failed] }); };
  const fail = (photo: V3Photo, reason: string) => {
    progress.failed.push({ name: photo.name, reason });
    failedIds.push({ id: photo.id, name: photo.name, message: reason });
  };

  return new Promise<SaveProgress>((resolve) => {
    let started = false;
    const finish = (stopped: boolean) => {
      const tally = tallyOutputs(made, shapeName);
      progress.summary = say(stopped ? 'saveStoppedFrom' : 'saveDoneFrom', { what: filesFromPhotos(tally.files, tally.photos) });
      onProgress({ ...progress, failed: [...progress.failed] });
      resolve({ ...progress, failed: [...progress.failed] });
      return formatLines(tally);
    };
    const jobId = engine.startTask({
      kind: 'share', name: say('shareJobTitle', { what: filesFromPhotos(planned.files, planned.photos) }), total: outputs.length,
      run: async (jobReport, jobSignal) => {
        started = true;
        report = jobReport;
        try {
          await saveBoth(engine, photos, doc, options, outputs, progress, made, fail, tell, jobSignal);
        } catch {
          // A failure the routes did not name: every file not yet made is reported, never silently dropped.
          const left = outputs.filter((out) => !made.includes(out)).slice(0, Math.max(0, progress.total - progress.done));
          for (const out of left) { const photo = photos.find((p) => p.id === out.photoId); if (photo) fail(photo, 'msgShareCouldNotDraw'); progress.done += 1; }
        }
        tell();
        return { failed: failedIds, notes: finish(jobSignal.aborted) };
      },
    });
    progress.jobId = jobId;
    tell();
    signal.addEventListener('abort', () => {
      engine.stopJob(jobId);
      // Stopped before the job began: it never runs, so the save ends here.
      setTimeout(() => { if (!started) finish(true); }, 0);
    }, { once: true });
  });
}

/** Both routes of a Formats save, inside the job: the engine's clean Your frame files, then every drawn file. */
async function saveBoth(
  engine: V3Engine, photos: readonly V3Photo[], doc: ShareDoc, options: { file: V3ExportFormat; quality: number; overlayCopy: boolean },
  outputs: readonly ShareOutput[], progress: SaveProgress, made: ShareOutput[], fail: (photo: V3Photo, reason: string) => void,
  tell: () => void, signal: AbortSignal,
): Promise<void> {
  const used = new Set<string>();
  const byId = new Map(photos.map((p) => [p.id, p]));

  // Route 1: the engine's export for each clean Your frame, counted in this job (not a second job of its own).
  const engineOutputs = outputs.filter((o) => isEngineFile(o.shape, photoShare(doc, o.photoId), o.overlay));
  const engineIds = [...new Set(engineOutputs.map((o) => o.photoId))];
  if (engineIds.length) {
    const before = progress.done;
    const result = await engine.exportPhotos({
      photoIds: engineIds, format: options.file, longEdge: null, quality: options.quality / 100, formats: ['full'], inJob: false,
    }, (p) => { progress.done = before + p.done; tell(); }, signal);
    // Only files really saved or really failed are done: a file a Stop kept the engine from making is neither.
    const settled = engineFilesSettled(engineOutputs, result);
    for (const out of engineOutputs) if (settled.saved.has(out.photoId)) made.push(out);
    progress.saved += engineOutputs.filter((o) => settled.saved.has(o.photoId)).length;
    for (const f of settled.failed) {
      const photo = byId.get(f.id);
      if (photo) fail(photo, f.message);
    }
    progress.done = before + settled.done;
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
      for (const _ of list) { fail(photo, got.reason); progress.done += 1; }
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
          made.push(out);
          await pause(DOWNLOAD_GAP_MS);
        } catch (error) {
          fail(photo, error instanceof Error && /^msg/.test(error.message) ? error.message : 'msgShareCouldNotDraw');
        }
        progress.done += 1;
        tell();
      }
    } finally {
      source.image.close();
      engine.cancelDetail(id);
    }
  }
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

/**
 * A blurred (and dimmed) copy of a photo, drawn to cover a page of this size: the background "Photo…" of a collage.
 * It is made at the page's own size, so it is never reported as enlarged; the photo itself is only read.
 */
function blurredCover(image: CanvasImageSource, sw: number, sh: number, width: number, height: number, bg: Extract<CollageBackground, { kind: 'blurred-photo' }>): HTMLCanvasElement {
  const [canvas, ctx] = canvasOf(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  ctx.fillStyle = bg.fallbackColour;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const scale = Math.max(canvas.width / sw, canvas.height / sh);
  const radius = Math.max(canvas.width, canvas.height) * bg.blur / 100;
  ctx.filter = radius > 0 ? `blur(${radius.toFixed(1)}px)` : 'none';
  // Drawn a little larger than the page so the blur's soft edge falls outside it.
  const pad = radius * 2;
  ctx.drawImage(image, (canvas.width - sw * scale) / 2 - pad, (canvas.height - sh * scale) / 2 - pad, sw * scale + pad * 2, sh * scale + pad * 2);
  ctx.filter = 'none';
  if (bg.dim > 0) { ctx.fillStyle = `rgba(0,0,0,${bg.dim})`; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  return canvas;
}

/** Save the collage's active page with V2's collage renderer (the same geometry as the preview). */
export async function saveCollage(
  engine: V3Engine, doc: CollageDocument, page: SharePage, photos: ReadonlyMap<string, V3Photo>, onProgress: (p: SaveProgress) => void,
  background?: CollageBackground,
): Promise<SaveProgress> {
  const progress: SaveProgress = { done: 0, total: 1, saved: 0, inJob: 0, failed: [], jobId: null };
  const blur = background?.kind === 'blurred-photo' ? background : null;
  let backgroundPending = !!collagePage(doc).backgroundPhotoId;
  const load = async (id: string, need?: { width: number; height: number }): Promise<CollageImage> => {
    const photo = photos.get(id);
    if (!photo) throw new Error('msgShareNeedsEdit');
    const got = await fullSource(engine, photo);
    if ('reason' in got) throw new Error(got.reason);
    // The renderer asks for the background photo first, at the page's size.
    if (backgroundPending && id === collagePage(doc).backgroundPhotoId && blur && need) {
      backgroundPending = false;
      const canvas = blurredCover(got.source.image, got.source.width, got.source.height, need.width, need.height, blur);
      got.source.image.close();
      engine.cancelDetail(id);
      return { image: canvas, width: canvas.width, height: canvas.height, release: () => release(canvas) };
    }
    backgroundPending = false;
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

async function jpegBytes(canvas: HTMLCanvasElement, quality = 92): Promise<Uint8Array> {
  return new Uint8Array(await (await encode(canvas, quality)).arrayBuffer());
}

/**
 * Save the collage's active page as a PDF photobook page (pdfPhotobook.ts): 300 ppi, 3 mm bleed, every photo embedded
 * as a full-size JPEG of its base frame (never resampled). A frame that would be enlarged in print stops the save, as
 * for the JPEG page; the panel counts them before Save is offered.
 */
export async function saveCollagePdf(
  engine: V3Engine, doc: CollageDocument, size: PdfSize, photos: ReadonlyMap<string, V3Photo>, onProgress: (p: SaveProgress) => void,
  background?: CollageBackground,
): Promise<SaveProgress> {
  const page = collagePage(doc);
  const filled = page.slots.filter((slot) => slot.photoId);
  const progress: SaveProgress = { done: 0, total: filled.length + 1, saved: 0, inJob: 0, failed: [], jobId: null };
  const tell = () => onProgress({ ...progress, failed: [...progress.failed] });
  const name = `inflight-photobook-${size}.pdf`;
  try {
    const check = pdfCheck(page, doc.format, size, (id) => { const p = photos.get(id); return p && p.edit.pixels ? photoBase(p) : null; });
    if (check.unsupported) throw new Error('collagePdfUnsupported');
    if (check.low > 0) throw new Error('collagePdfEnlarged');
    // The page keeps its own shape on the paper (pageOnPaper), with the gap already taken off each frame.
    const placed = pdfFrames(page, doc.format, size);
    const frames: PhotobookFrame[] = [];
    for (const [index, slot] of page.slots.entries()) {
      const at = placed[index];
      const frame: PhotobookFrame = { x: at.x, y: at.y, w: at.w, h: at.h, image: null, zoom: slot.zoom, panX: slot.panX, panY: slot.panY };
      const photo = slot.photoId ? photos.get(slot.photoId) : null;
      if (photo) {
        const got = await fullSource(engine, photo);
        if ('reason' in got) throw new Error(got.reason);
        try {
          const [canvas, ctx] = canvasOf(got.source.width, got.source.height);
          try {
            ctx.drawImage(got.source.image, 0, 0);
            frame.image = { jpeg: await jpegBytes(canvas) };
          } finally {
            release(canvas);
          }
        } finally {
          got.source.image.close();
          engine.cancelDetail(photo.id);
        }
        progress.done += 1;
        tell();
      }
      frames.push(frame);
    }
    let backgroundImage = null;
    const blur = background?.kind === 'blurred-photo' ? background : null;
    const bgPhoto = page.backgroundPhotoId ? photos.get(page.backgroundPhotoId) : null;
    if (blur && bgPhoto) {
      const got = await fullSource(engine, bgPhoto);
      if ('reason' in got) throw new Error(got.reason);
      try {
        // A blurred background carries no detail: drawn at 100 ppi of the page with its bleed, embedded as is.
        const mm = size === 'a3' ? { width: 297, height: 420 } : { width: 210, height: 297 };
        const px = (v: number) => Math.round(((v + 2 * PDF_BLEED_MM) / 25.4) * 100);
        const canvas = blurredCover(got.source.image, got.source.width, got.source.height, px(mm.width), px(mm.height), blur);
        try { backgroundImage = { jpeg: await jpegBytes(canvas, 85) }; } finally { release(canvas); }
      } finally {
        got.source.image.close();
        engine.cancelDetail(bgPhoto.id);
      }
    }
    const result = writePhotobookPdf([{ backgroundColour: page.background, backgroundImage, gap: 0, frames }], { size, bleedMm: PDF_BLEED_MM, dpi: PDF_DPI });
    // The background (frame 0) is blurred on purpose; a photo frame below 300 ppi is never printed enlarged.
    if (result.warnings.some((w) => w.frame > 0)) throw new Error('collagePdfEnlarged');
    downloadBlob(new Blob([result.bytes as BlobPart], { type: 'application/pdf' }), name);
    progress.saved = 1;
  } catch (error) {
    progress.failed.push({ name, reason: error instanceof Error && /^(msg|collage)/.test(error.message) ? error.message : 'msgShareCouldNotDraw' });
  }
  progress.done = progress.total;
  tell();
  return progress;
}
