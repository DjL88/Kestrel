/**
 * Share (P7): saving. A Formats or Carousel save is ONE Jobs item (`engine.startTask`, kind 'share' or 'export') for every photo
 * and file in it, with one progress bar, and it goes AHEAD of the edit queue (owner, 30 Nov 2026): while it runs,
 * background (pick-queue) edits wait, the photo on screen or one asked for now still goes first (heavyLock), and a photo
 * not edited yet is edited first at the save's priority (`engine.prepareForExport`). It
 * keeps going when the person leaves Share and ends with a receipt. Every file is full size, never enlarged; originals
 * are only ever read. Inside the job, two routes:
 *
 * 1. The engine's export (`engine.exportNow`) makes each photo's clean "Your frame" file (JPEG or 16-bit TIFF, exact
 *    16-bit develop).
 * 2. Every other file (other formats, borders, overlays, carousel panels) is drawn by the SAME code as the preview
 *    (shareDraw.ts) from the engine's full-size exact develop (`engine.detailTiles` of the base frame), as JPEG.
 *    A Formats save's job (kind 'share') and its receipt count every file of every chosen format ("3 files from 1
 *    photo", one line per format). (Before, its receipt said "1 of 1" for one photo however many formats were saved.)
 *    Files too large for this browser's canvas are refused with a reason (msgShareTooLarge), never shrunk; a collage
 *    with a photo that would be enlarged is not saved (msgShareEnlarged).
 *
 * Two choices the person makes on the panel (V2's, simpler): "Save as: Files | ZIP" puts every file of the save in one
 * ZIP (in parts of at most 500 MB, shareZip.ts), and "At each platform's size" saves a social format at the size its
 * platform shows (core shareShapes `platformFit`), only ever smaller; off, every file is full size as above.
 */
import { collagePage, type CollageDocument } from '../../../core/collage';
import type { CollageBackground } from '../../../core/collageBackground';
import { writePhotobookPdf, type PhotobookFrame } from '../../../core/pdfPhotobook';
import { pdfCheck, pdfFrames, PDF_BLEED_MM, PDF_DPI, type PdfSize } from '../collageEdit';
import { maxCanvasPixels } from '../../../core/exportLimits';
import { DEFAULT_EDIT } from '../../../core/photoEdits';
import { tagSrgb } from '../../../core/iccEmbed';
import { encodeCollagePage, renderCollagePage, type CollageImage } from '../../../core/collagePageRender';
import type { CarouselPlan } from '../../../core/carouselSplit';
import { finishOf, photoShare, type PhotoShare, type ShareDoc, type ShareOutput } from '../../../core/shareDoc';
import { platformFit, shareFileName, type ShareShape } from '../../../core/shareShapes';
import { PAGE_FORMAT, type SharePage } from '../../../core/shareCollage';
import type { V3CloudRoute, V3CloudTally, V3Engine, V3ExportEdit, V3ExportFormat, V3Photo } from '../../contract';
import { pause, DOWNLOAD_GAP_MS } from '../../engine/export';
import { engineSaveKey, saveOneFile, startSavingFiles, stoppingOnDecline, type SavingFiles } from '../../../providers/v3Save';
import { basePixelRect, isEngineFile, layoutShape, photoBase, photoFacts, photoOutputs, type PhotoBase } from '../sharePlan';
import { captionBlock, type CarouselMark, type CarouselPanel } from './CarouselView';
import { sharePlace } from '../placeWords';
import { withPlaceXmp } from '../../engine/placeXmp';
import { T, say } from '../text';
import { editReceiptName, editReceiptText, type EditReceiptWords } from '../../../core/editReceipt';
import { language } from '../../../i18n/messages';
import { ADJUST_SLIDERS } from '../sliders';
import { evidenceFor } from '../../../core/evidenceBadges';
import { engineFilesSettled, filesFromPhotos, formatLines, tallyOutputs } from '../shareTally';
import { shapeName } from './FormatsCanvas';
import { zipName, zipSaving, type ZipSaving } from '../shareZip';
import { colourOf, drawCollageMark, drawMarkOnPiece, drawRows, drawShape, fontsReady, loadImage, splitInk, type DrawSource } from './shareDraw';

/** `inJob`: files the engine's export job is making (its progress is in the Jobs bar). */
export interface SaveProgress { done: number; total: number; saved: number; stopped?: boolean; inJob: number; failed: { name: string; reason: string }[]; jobId: string | null }

/** The largest canvas this browser can draw (iOS and iPadOS Safari stop near 16.7 MP); larger files are refused, never shrunk. */
function canvasLimit(): number {
  return maxCanvasPixels({ userAgent: navigator.userAgent, platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints });
}

/**
 * The full-size exact picture of a photo's base frame, or the reason it cannot be had. While the caller holds the
 * picture the engine counts the photo as looked at closely: the caller calls `engine.cancelDetail(id)` when done.
 */
export async function fullSource(engine: V3Engine, photo: V3Photo): Promise<{ source: DrawSource & { image: ImageBitmap }; base: PhotoBase } | { reason: string }> {
  const base = photoBase(photo);
  if (base.turned) return { reason: 'msgShareTurned' };
  const rect = basePixelRect(base);
  if (!rect) return { reason: 'msgShareNeedsEdit' };
  if (rect.width * rect.height > canvasLimit()) return { reason: 'msgShareTooLarge' };
  const tiles = await engine.detailTiles(photo.id, [rect]);
  const tile = tiles[0];
  // Nothing came: stop looking closely now, or editing your best would keep waiting for this photo (engine.detailTiles).
  if (!tile) { engine.cancelDetail(photo.id); return { reason: 'msgShareNeedsEdit' }; }
  return { source: { image: tile.bitmap, width: tile.bitmap.width, height: tile.bitmap.height, rect: base.rect }, base };
}

async function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', Math.min(1, Math.max(0.5, quality / 100))));
  if (!blob || !blob.size) throw new Error('msgShareCouldNotDraw');
  // Canvas pixels are sRGB but the browser writes no colour tag: embed the sRGB profile (P0.6).
  return tagSrgb(blob, 'jpeg');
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

/**
 * A drawn file at its platform's size: the full-size canvas scaled DOWN into a new one (high-quality smoothing). The
 * same canvas when there is nothing to do (not a social format, or already that small): never enlarged.
 */
function atPlatformSize(canvas: HTMLCanvasElement, shape: ShareShape): HTMLCanvasElement {
  const fit = platformFit(shape.preset, { width: canvas.width, height: canvas.height });
  if (!fit) return canvas;
  const [small, ctx] = canvasOf(fit.width, fit.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // `source` trims a pixel or three when the shape's rounded ratio differs from the platform's exact pixels (1.91 vs 1080 × 566).
  ctx.drawImage(canvas, fit.source.x, fit.source.y, fit.source.width, fit.source.height, 0, 0, fit.width, fit.height);
  release(canvas);
  return small;
}

/** The same full-size canvas/JPEG output for Formats Save and Print. */
async function renderShareJpeg(got: Exclude<Awaited<ReturnType<typeof fullSource>>, { reason: string }>, photo: V3Photo,
  share: PhotoShare, shape: ShareShape, overlay: boolean, quality: number, platformSize: boolean, colour: ReturnType<typeof colourOf>): Promise<{ blob: Blob; aspect: number }> {
  const { source, base } = got;
  const finish = finishOf(share, shape.id);
  const layout = layoutShape(shape, base, share.overrides[shape.id], finish);
  if (!layout) throw new Error('msgShareCouldNotDraw');
  const own = overlay && finish.watermark.kind === 'image' && finish.watermark.imageData ? await loadImage(finish.watermark.imageData) : null;
  const [canvas, ctx] = canvasOf(layout.output.width, layout.output.height);
  let file = canvas;
  try {
    drawShape(ctx, source, base, layout, finish, photoFacts(photo, sharePlace(photo, share.place)), overlay, colour, 1, own);
    if (platformSize) file = atPlatformSize(canvas, shape);
    return { blob: await encode(file, quality), aspect: layout.plan.aspect };
  } finally { release(file); }
}

/** One in-memory JPEG, using Export's pixel path, without creating a save receipt or writing a file. */
export async function sharePrintJpeg(engine: V3Engine, id: string, share: PhotoShare, shape: ShareShape, overlay: boolean,
  quality: number, signal: AbortSignal): Promise<Blob> {
  if (isEngineFile(shape, share, overlay)) {
    let image: Blob | undefined;
    const result = await engine.exportNow({ photoIds: [id], format: 'jpeg', longEdge: null, quality: quality / 100, formats: ['full'],
      saveTo: { where: null, save: async (blob) => { image = blob; } } }, () => undefined, signal);
    if (image && !signal.aborted) return image;
    throw new Error(result.failed[0]?.message ?? 'msgShareCouldNotDraw');
  }
  const photo = await engine.prepareForExport(id, signal);
  if (!photo || signal.aborted) throw new Error('msgShareNeedsEdit');
  const got = await fullSource(engine, photo);
  if ('reason' in got) throw new Error(got.reason);
  try {
    if (signal.aborted) throw new Error('msgExportCancelled');
    await fontsReady([finishOf(share, shape.id)]);
    const { image, width, height } = got.source;
    return (await renderShareJpeg(got, photo, share, shape, overlay, quality, false, colourOf(image, width, height))).blob;
  } finally {
    got.source.image.close();
    engine.cancelDetail(id);
  }
}

/**
 * Close a ZIP save: write what is left, count as saved only the files inside ZIPs that were written, and name any
 * ZIP that could not be written.
 */
async function closeZip(zipped: ZipSaving | null, failed: Failed[]) {
  if (!zipped) return null;
  const got = await zipped.close();
  for (const name of got.failedParts) failed.push({ id: '', name, message: 'msgExportFailed' });
  for (const name of got.cancelledParts) failed.push({ id: '', name, message: 'msgExportCancelled' });
  return got;
}

/** Use the same words as Adjust, and keep dates and advanced values stable for sharing. */
function editSummaryWords(): EditReceiptWords {
  const number = new Intl.NumberFormat(language, { useGrouping: false, maximumFractionDigits: 3 });
  return {
    title: `${T.appName} · ${T.editSummaryTitle}`,
    photo: T.canvasLabel,
    saved: T.editSummarySaved,
    formats: T.editSummaryFormats,
    source: T.editSummarySource,
    picture: { 'raw-decoded': T.editSummaryRaw, 'embedded-preview': T.sourcePreview, 'picture-file': T.editSummaryImage, unknown: T.editSummaryUnknown },
    promise: T.editSummaryPromise,
    changes: T.editSummaryChanges,
    technical: T.editSummaryTechnical,
    none: T.editSummaryNone,
    sliders: new Map(ADJUST_SLIDERS.map(({ field, label }) => [field, T[label]])),
    number: (value) => number.format(value),
  };
}

/** How many files a save makes. */
export function countFiles(doc: ShareDoc, photos: readonly V3Photo[], overlayCopy: boolean): number {
  return photoOutputs(doc, photos, overlayCopy, sharePlace).length;
}

type Failed = { id: string; name: string; message: string };

/** One stable key per requested Share result, shared by its write and final receipt. */
export function shareReceiptKey(doc: ShareDoc, out: ShareOutput): string {
  return isEngineFile(out.shape, photoShare(doc, out.photoId), out.overlay)
    ? engineSaveKey(out.photoId, 'full')
    : JSON.stringify(['drawn', out.photoId, out.shape.id, out.overlay]);
}

export function savedZipShareOutputs(doc: ShareDoc, made: readonly ShareOutput[], writtenKeys: readonly string[]): ShareOutput[] {
  const written = new Set(writtenKeys);
  return made.filter((out) => written.has(shareReceiptKey(doc, out)));
}

/**
 * Where a save's files go: downloads in a browser; in the desktop app, one folder question for the whole save (shared
 * with the engine's own export, so one question). Null: the question was cancelled, nothing is made (the job ends as
 * stopped, each file listed as cancelled). A folder that cannot be written: each file is listed as not saved.
 */
async function savingFor(stop: () => void): Promise<{ saving: SavingFiles } | { message: 'msgExportCancelled' | 'msgExportFailed' }> {
  try {
    const saving = await startSavingFiles();
    // Phone and tablet apps ask for each file: a cancelled Save dialog stops the whole save (`stop`), as a cancelled
    // folder question does on the desktop.
    return saving ? { saving: stoppingOnDecline(saving, stop) } : { message: 'msgExportCancelled' };
  } catch {
    return { message: 'msgExportFailed' };
  }
}

/**
 * Save every ticked format of these photos as ONE Jobs item (kind 'share'), ahead of the edit queue; returns the job id.
 * N photos with M formats each make N × M files (plus any "With overlay" copies): the job's title, progress and receipt
 * count FILES ("Share · 3 files from 1 photo", "3 of 3 files saved"), and the receipt lists each format ("Instagram
 * 4:5: 1 file"). `onEnd` is told the closing words ("Saved 3 files from 1 photo. Originals untouched.") when it ends.
 * Only files really written (desktop) or handed to the browser (web) are counted as saved; the receipt says where, and
 * "Nothing was saved." when none was.
 */
export function startShareSave(
  engine: V3Engine, photos: readonly V3Photo[], doc: ShareDoc,
  options: { file: V3ExportFormat; quality: number; overlayCopy: boolean; cloud?: V3CloudRoute | null; zip?: boolean; platformSize?: boolean; cameraDetails?: boolean; editReceipt?: boolean },
  onEnd?: (summary: string) => void,
): string {
  const outputs = photoOutputs(doc, photos, options.overlayCopy, sharePlace);
  const planned = tallyOutputs(outputs, shapeName);
  const order = photos.map((p) => p.id).filter((id) => outputs.some((o) => o.photoId === id));
  const onlyPhoto = order.length === 1 ? photos.find((p) => p.id === order[0])?.name : null;
  // Save the edits shown when the person asked, before choosing a folder or waiting for another file.
  const editsAtSave = new Map<string, V3ExportEdit>();
  const requested = new Set(order);
  for (const p of photos) {
    if (!requested.has(p.id)) continue;
    editsAtSave.set(p.id, {
      recipe: p.edit.recipe ?? DEFAULT_EDIT,
      framing: p.edit.framing ?? null,
      ...(!p.edit.recipe ? { sourceOnly: true } : {}),
    });
  }
  const jobId: string = engine.startTask({
    kind: 'share',
    name: [say('shareJobTitle', { what: filesFromPhotos(planned.files, planned.photos) }), onlyPhoto].filter(Boolean).join(' · '),
    total: outputs.length,
    run: async (report, signal) => {
      const failed: Failed[] = [];
      /** The files really saved, for the receipt's lines and the closing words. */
      const made: ShareOutput[] = [];
      let done = 0;
      const step = () => report(done, outputs.length);
      const used = new Set<string>();
      // One job, one receipt: it counts only the files really written (or handed to the browser), and says where.
      let where: string | null = null;
      /** With cloud processing confirmed for this save: where its clean files were made. */
      let cloud: V3CloudTally | undefined;
      let zipped: ZipSaving | null = null;
      const finish = async () => {
        const archive = await closeZip(zipped, failed);
        const savedOutputs = archive ? savedZipShareOutputs(doc, made, archive.writtenKeys) : made;
        const tally = tallyOutputs(savedOutputs, shapeName);
        onEnd?.(tally.files === 0 ? T.savedNothing : say(signal.aborted ? 'saveStoppedFrom' : 'saveDoneFrom', { what: filesFromPhotos(tally.files, tally.photos) }));
        // The receipt says whether camera details went in, and into how many files (full-size JPEGs only; never location).
        const detailed = options.cameraDetails === true && options.file === 'jpeg'
          ? savedOutputs.filter((o) => isEngineFile(o.shape, photoShare(doc, o.photoId), o.overlay)).length : 0;
        const detailsLine = tally.files === 0 ? [] : [detailed > 0 ? say('receiptCameraDetailsIn', { count: detailed }) : T.receiptCameraDetailsOut];
        return { failed, notes: [...formatLines(tally), ...detailsLine], ...(tally.files > 0 ? { saved: { count: tally.files, where } } : {}), ...(cloud ? { cloud } : {}) };
      };
      const place = await savingFor(() => engine.stopJob(jobId));
      if (!('saving' in place)) {
        for (const o of outputs) failed.push({ id: o.photoId, name: photos.find((p) => p.id === o.photoId)?.name ?? o.photoId, message: place.message });
        return finish();
      }
      zipped = options.zip ? zipSaving(place.saving, zipName('share')) : null;
      const saving = zipped ?? place.saving;
      where = saving.where;
      // Cloud confirmed: every clean "Your frame" file goes in ONE engine export, so the service works on several at once
      // while this device does the rest (and anything the service cannot do). Other shapes are drawn here, below.
      const batched = new Set<string>();
      if (options.cloud) {
        const engineOutputs = outputs.filter((o) => isEngineFile(o.shape, photoShare(doc, o.photoId), o.overlay));
        const engineIds = order.filter((id) => engineOutputs.some((o) => o.photoId === id));
        const names = new Map(photos.map((p) => [p.id, p.name]));
        const got = await engine.exportNow({
          photoIds: engineIds, editsAtSave, format: options.file, longEdge: null, quality: options.quality / 100, formats: ['full'], saveTo: saving, cameraDetails: options.cameraDetails === true, cloud: options.cloud,
        }, (p) => report(done + engineFilesSettled(engineOutputs, p).done, outputs.length), signal);
        const settled = engineFilesSettled(engineOutputs, got);
        for (const out of engineOutputs) if (settled.saved.has(out.photoId)) made.push(out);
        for (const f of settled.failed) failed.push({ id: f.id, name: names.get(f.id) ?? f.id, message: f.message });
        done += settled.done;
        step();
        for (const id of engineIds) batched.add(id);
        cloud = got.cloud;
      }
      /** Every file of this photo is the engine's own clean "Your frame" file (route 1 only). */
      const engineOnly = (id: string) => {
        const list = outputs.filter((o) => o.photoId === id);
        const share = photoShare(doc, id);
        // A photo whose clean files went in the cloud's batched export above is not exported again.
        return !batched.has(id) && list.length > 0 && list.every((o) => isEngineFile(o.shape, share, o.overlay));
      };
      for (let at = 0; at < order.length; at += 1) {
        const id = order[at];
        if (signal.aborted) break;
        // Photos in a row whose files all come from the engine's export go to it as ONE run, so it can develop several
        // side by side (the develop pool, engine.ts) while still saving them in this order. Each is edited first when it
        // is not yet, as below (the engine's export does that per photo). The same files, byte for byte.
        if (engineOnly(id)) {
          const run = [id];
          while (at + 1 < order.length && engineOnly(order[at + 1])) { at += 1; run.push(order[at]); }
          const runOutputs = outputs.filter((o) => run.includes(o.photoId));
          const before = done;
          const got = await engine.exportNow(
            { photoIds: run, editsAtSave, format: options.file, longEdge: null, quality: options.quality / 100, formats: ['full'], saveTo: saving, cameraDetails: options.cameraDetails === true },
            (p) => { done = before + engineFilesSettled(runOutputs, p).done; step(); }, signal,
          );
          const settled = engineFilesSettled(runOutputs, got);
          for (const out of runOutputs) if (settled.saved.has(out.photoId)) made.push(out);
          for (const f of settled.failed) failed.push({ id: f.id, name: photos.find((photo) => photo.id === f.id)?.name ?? f.id, message: f.message });
          done = before + settled.done;
          step();
          continue;
        }
        const list = outputs.filter((o) => o.photoId === id);
        const fail = (name: string, message: string, count = 1) => { for (let i = 0; i < count; i += 1) failed.push({ id, name, message }); done += count; step(); };
        // Its clean files went in the batched export above, and it has nothing else to draw.
        if (batched.has(id) && list.every((o) => isEngineFile(o.shape, photoShare(doc, id), o.overlay))) continue;
        // Edited first when it is not yet, ahead of the edit queue: the files carry the edit.
        const photo = await engine.prepareForExport(id, signal);
        if (signal.aborted) break;
        if (!photo) { fail(id, 'msgPhotoNotFound', list.length); continue; }
        const share = photoShare(doc, id);
        // Route 1: the engine's own export for a clean Your frame, counted in this job (not a second job of its own).
        const engineFiles = batched.has(id) ? [] : list.filter((o) => isEngineFile(o.shape, share, o.overlay));
        if (engineFiles.length) {
          const got = await engine.exportNow({ photoIds: [id], editsAtSave, format: options.file, longEdge: null, quality: options.quality / 100, formats: ['full'], saveTo: saving, cameraDetails: options.cameraDetails === true }, () => undefined, signal);
          // Only files really saved or really failed are done: a file a Stop kept the engine from making is neither.
          const settled = engineFilesSettled(engineFiles, got);
          for (const out of engineFiles) if (settled.saved.has(out.photoId)) made.push(out);
          for (const f of settled.failed) failed.push({ id, name: photo.name, message: f.message });
          done += settled.done;
          step();
        }
        // Route 2: everything else, drawn as the preview is, from the full-size develop.
        const rest = list.filter((o) => !isEngineFile(o.shape, share, o.overlay));
        if (!rest.length || signal.aborted) continue;
        const got = await fullSource(engine, photo);
        if (signal.aborted) { if (!('reason' in got)) { got.source.image.close(); engine.cancelDetail(id); } break; }
        if ('reason' in got) { fail(photo.name, got.reason, rest.length); continue; }
        const { source } = got;
        const colour = colourOf(source.image, source.width, source.height);
        try {
          await fontsReady(rest.map((o) => finishOf(share, o.shape.id)));
          for (const out of rest) {
            if (signal.aborted) break;
            try {
              const { blob, aspect } = await renderShareJpeg(got, photo, share, out.shape, out.overlay, options.quality, options.platformSize === true, colour);
              await saving.save(await withPlaceXmp(blob, photo), shareFileName(photo.name, out.shape, aspect, out.overlay, 'jpg', used), shareReceiptKey(doc, out));
              made.push(out);
              await pause(DOWNLOAD_GAP_MS);
            } catch (error) {
              failed.push({ id, name: photo.name, message: error instanceof Error && /^msg/.test(error.message) ? error.message : 'msgShareCouldNotDraw' });
            }
            done += 1;
            step();
          }
        } finally {
          source.image.close();
          engine.cancelDetail(id);
        }
      }
      // X7: off by default. One readable receipt per photo really saved, beside its files; never the original.
      if (options.editReceipt === true && !signal.aborted) {
        const words = editSummaryWords();
        for (const id of order) {
          if (signal.aborted) break;
          const written = made.filter((output) => output.photoId === id);
          const photo = photos.find((p) => p.id === id);
          if (!photo || !written.length) continue;
          const share = photoShare(doc, id);
          const formats = [...new Set(written.map((out) => options.file === 'tiff16' && isEngineFile(out.shape, share, out.overlay) ? T.fileTiff : T.fileJpeg))];
          const picture = evidenceFor({ kind: photo.kind, fromSensor: photo.edit.fromSensor, measured: Boolean(photo.measures) }).picture;
          const text = editReceiptText({ photoName: photo.name, recipe: photo.edit.recipe, formats, picture, savedAt: new Date() }, words);
          try {
            await saving.save(new Blob([text], { type: 'text/plain;charset=utf-8' }), editReceiptName(photo.name));
          } catch {
            failed.push({ id, name: editReceiptName(photo.name), message: 'msgShareCouldNotDraw' });
          }
        }
      }
      return finish();
    },
  });
  return jobId;
}

/** Save a carousel as ONE Jobs item, ahead of the edit queue: one wide photo cut into panels, or several photos each framed in the panel's shape. */
export function startCarouselSave(engine: V3Engine, panels: readonly CarouselPanel[], quality: number, zip = false): string {
  const jobId: string = engine.startTask({
    kind: 'share',
    name: `${T.shareModeCarousel} · ${say('carouselPanels', { count: panels.length })}`,
    total: panels.length,
    run: async (report, signal) => {
      const failed: Failed[] = [];
      const used = new Set<string>();
      let count = 0;
      const place = await savingFor(() => engine.stopJob(jobId));
      if (!('saving' in place)) {
        for (const { photo } of panels) failed.push({ id: photo.id, name: photo.name, message: place.message });
        return { failed };
      }
      const zipped = zip ? zipSaving(place.saving, zipName('carousel')) : null;
      const saving = zipped ?? place.saving;
      let held: { id: string; got: Awaited<ReturnType<typeof fullSource>> } | null = null;
      try {
        for (let index = 0; index < panels.length; index += 1) {
          if (signal.aborted) break;
          const { cut, text, caption, whole, mark, fileTag } = panels[index];
          if (!held || held.id !== panels[index].photo.id) {
            if (held && !('reason' in held.got)) { held.got.source.image.close(); engine.cancelDetail(held.id); }
            const fresh = (await engine.prepareForExport(panels[index].photo.id, signal)) ?? panels[index].photo;
            held = { id: fresh.id, got: await fullSource(engine, fresh) };
          }
          if (signal.aborted) break;
          const photo = panels[index].photo;
          const got = held.got;
          if ('reason' in got) { failed.push({ id: photo.id, name: photo.name, message: got.reason }); report(index + 1, panels.length); continue; }
          try {
            // The cut is in pixels of the base frame; the full-size source is exactly the base frame.
            const r = cut(got.base);
            if (!r) throw new Error('msgShareCouldNotDraw');
            const sx = got.source.width / got.base.width, sy = got.source.height / got.base.height;
            const [canvas, ctx] = canvasOf(r.width, r.height);
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(got.source.image, r.x * sx, r.y * sy, r.width * sx, r.height * sy, 0, 0, r.width, r.height);
            if (text.trim()) {
              const block = captionBlock(text, caption);
              await fontsReady([{ overlay: block, watermark: { kind: 'none', text: '', size: 0.06, opacity: 1, at: 'centre' }, border: { kind: 'none', width: 0 } }]);
              drawRows(ctx, block, photoFacts(photo, sharePlace(photo)), { x: 0, y: 0, width: r.width, height: r.height }, Math.min(r.width, r.height), null);
            }
            // The watermark is placed on the whole picture (the strip or the grid) and each panel draws its share, so a
            // mark across a join meets exactly; the same code draws the preview (CarouselView PanelCanvas).
            const w = whole(got.base);
            if (mark && w) {
              if (mark.mark.kind === 'signature') await fontsReady([{ overlay: { ...captionBlock('', caption), on: false }, watermark: mark.mark, border: { kind: 'none', width: 0 } }]);
              const ink = splitInk(mark.mark, mark.own, w, got.source.image, (a) => ({ x: a.x * sx, y: a.y * sy, width: a.width * sx, height: a.height * sy }));
              drawMarkOnPiece(ctx, mark.mark, mark.own, w, r, 1, ink);
            }
            const blob = await encode(canvas, quality);
            release(canvas);
            const dot = photo.name.lastIndexOf('.');
            const stem = (dot > 0 ? photo.name.slice(0, dot) : photo.name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_');
            let name = `${stem}-inflight-${fileTag}.jpg`;
            for (let n = 2; used.has(name); n += 1) name = `${stem}-inflight-${fileTag}-${n}.jpg`;
            used.add(name);
            await saving.save(await withPlaceXmp(blob, photo), name);
            count += 1;
            await pause(DOWNLOAD_GAP_MS);
          } catch (error) {
            failed.push({ id: photo.id, name: photo.name, message: error instanceof Error && /^msg/.test(error.message) ? error.message : 'msgShareCouldNotDraw' });
          }
          report(index + 1, panels.length);
        }
      } finally {
        if (held && !('reason' in held.got)) { held.got.source.image.close(); engine.cancelDetail(held.id); }
      }
      const archive = await closeZip(zipped, failed);
      if (archive) count = archive.written;
      return { failed, ...(count > 0 ? { saved: { count, where: saving.where } } : {}) };
    },
  });
  return jobId;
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

/** Stop can prevent a save from starting; it cannot take back a write already handed to the platform. */
function checkCollageStop(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error('msgExportCancelled');
}

/** Save the collage's active page with V2's collage renderer (the same geometry as the preview). */
export async function saveCollage(
  engine: V3Engine, doc: CollageDocument, page: SharePage, photos: ReadonlyMap<string, V3Photo>, onProgress: (p: SaveProgress) => void,
  background?: CollageBackground,
  /** The Formats watermark, drawn on the page ("Add my watermark"), as the preview shows it. */
  mark: CarouselMark | null = null,
  signal?: AbortSignal,
): Promise<SaveProgress> {
  const progress: SaveProgress = { done: 0, total: 1, saved: 0, inJob: 0, failed: [], jobId: null };
  const blur = background?.kind === 'blurred-photo' ? background : null;
  let backgroundPending = !!collagePage(doc).backgroundPhotoId;
  const load = async (id: string, need?: { width: number; height: number }): Promise<CollageImage> => {
    checkCollageStop(signal);
    const photo = photos.get(id);
    if (!photo) throw new Error('msgShareNeedsEdit');
    const got = await fullSource(engine, photo);
    if ('reason' in got) { checkCollageStop(signal); throw new Error(got.reason); }
    if (signal?.aborted) {
      got.source.image.close();
      engine.cancelDetail(id);
      checkCollageStop(signal);
    }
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
    checkCollageStop(signal);
    const format = PAGE_FORMAT[page];
    const output = format === 'a4-portrait' ? { kind: 'print' as const, dpi: 300 as const } : { kind: 'social' as const, scale: { kind: 'x2' as const } };
    // Never enlarged: a window with too few pixels for this page stops the save (the panel says how many, before).
    let enlarged = 0;
    const canvas = await renderCollagePage({ ...doc, format }, collagePage(doc), load, false, { output, onWindow: (drawn) => { if (drawn.low) enlarged += 1; } });
    let blob: Blob;
    try {
      checkCollageStop(signal);
      if (enlarged > 0) throw new Error('msgShareEnlarged');
      if (mark) {
        await fontsReady([{ overlay: { on: false, at: 'centre', rows: [] }, watermark: mark.mark, border: { kind: 'none', width: 0 } }]);
        checkCollageStop(signal);
        const ctx = canvas.getContext('2d');
        if (ctx) drawCollageMark(ctx, mark, canvas.width, canvas.height);
      }
      blob = await encodeCollagePage(canvas, 'jpeg');
    } finally { release(canvas); }
    checkCollageStop(signal);
    if (!(await saveOneFile(blob, `inflight-collage-${page}.jpg`)).saved) throw new Error('msgExportCancelled');
    progress.saved = 1;
  } catch (error) {
    if (error instanceof Error && error.message === 'msgExportCancelled') progress.stopped = true;
    else progress.failed.push({ name: say('collageSave', { page }), reason: error instanceof Error && /^msg/.test(error.message) ? error.message : 'msgShareCouldNotDraw' });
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
  signal?: AbortSignal,
): Promise<SaveProgress> {
  const page = collagePage(doc);
  const filled = page.slots.filter((slot) => slot.photoId);
  const progress: SaveProgress = { done: 0, total: filled.length + 1, saved: 0, inJob: 0, failed: [], jobId: null };
  const tell = () => onProgress({ ...progress, failed: [...progress.failed] });
  const name = `inflight-photobook-${size}.pdf`;
  try {
    checkCollageStop(signal);
    const check = pdfCheck(page, doc.format, size, (id) => { const p = photos.get(id); return p && p.edit.pixels ? photoBase(p) : null; });
    if (check.unsupported) throw new Error('collagePdfUnsupported');
    if (check.low > 0) throw new Error('collagePdfEnlarged');
    // The page keeps its own shape on the paper (pageOnPaper), with the gap already taken off each frame.
    const placed = pdfFrames(page, doc.format, size);
    const frames: PhotobookFrame[] = [];
    for (const [index, slot] of page.slots.entries()) {
      checkCollageStop(signal);
      const at = placed[index];
      const frame: PhotobookFrame = { x: at.x, y: at.y, w: at.w, h: at.h, image: null, zoom: slot.zoom, panX: slot.panX, panY: slot.panY };
      const photo = slot.photoId ? photos.get(slot.photoId) : null;
      if (photo) {
        const got = await fullSource(engine, photo);
        if ('reason' in got) { checkCollageStop(signal); throw new Error(got.reason); }
        try {
          checkCollageStop(signal);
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
        checkCollageStop(signal);
        progress.done += 1;
        tell();
      }
      frames.push(frame);
    }
    let backgroundImage = null;
    const blur = background?.kind === 'blurred-photo' ? background : null;
    const bgPhoto = page.backgroundPhotoId ? photos.get(page.backgroundPhotoId) : null;
    if (blur && bgPhoto) {
      checkCollageStop(signal);
      const got = await fullSource(engine, bgPhoto);
      if ('reason' in got) { checkCollageStop(signal); throw new Error(got.reason); }
      try {
        checkCollageStop(signal);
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
    checkCollageStop(signal);
    const result = writePhotobookPdf([{ backgroundColour: page.background, backgroundImage, gap: 0, frames }], { size, bleedMm: PDF_BLEED_MM, dpi: PDF_DPI });
    // The background (frame 0) is blurred on purpose; a photo frame below 300 ppi is never printed enlarged.
    if (result.warnings.some((w) => w.frame > 0)) throw new Error('collagePdfEnlarged');
    if (!(await saveOneFile(new Blob([result.bytes as BlobPart], { type: 'application/pdf' }), name)).saved) throw new Error('msgExportCancelled');
    progress.saved = 1;
  } catch (error) {
    if (error instanceof Error && error.message === 'msgExportCancelled') progress.stopped = true;
    else progress.failed.push({ name, reason: error instanceof Error && /^(msg|collage)/.test(error.message) ? error.message : 'msgShareCouldNotDraw' });
  }
  progress.done = progress.total;
  tell();
  return progress;
}
