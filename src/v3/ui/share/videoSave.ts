/**
 * Share › Video: making the silent MP4 as an engine job (it shows in the Jobs bar, keeps going when the person leaves
 * Share and can be stopped there), and drawing the same plan as the on-screen preview.
 *
 * Pictures, only ever read (originals are never written):
 * - Zoom styles: the full-size exact develop of the photo's base frame (the same picture Share's shapes save from), so
 *   a tight zoom has real pixels; the engine never enlarges and says when the photo limits the zoom or the size.
 * - Before and after, RAW vs Edit: the two review previews of the same develop (same size, as the engine requires).
 *   The "RAW" side is labelled for what it is (see `rawSideOf`).
 * - Picks slideshow: each ready pick's review preview, best first, at most SLIDESHOW_MAX.
 * Where WebCodecs cannot encode H.264 the job is not started and the panel says so plainly; nothing is faked.
 */
import { outputSizeFor, VIDEO_FPS, type Rect, type VideoFramePlan, type VideoPlan, type VideoShape, type VideoSource } from '../../../core/videoMotion';
import { detectVideoEncode } from '../../../providers/videoEncode';
import { drawFrame, renderVideo, type VideoPicture } from '../../../providers/videoRender';
import type { V3Engine, V3Photo } from '../../contract';
import { saveOneFile } from '../../../providers/v3Save';
import { refinedSubject } from '../../engine/formats';
import { T, say } from '../text';
import {
  labelWord, picturesFor, planFor, rawSideOf, reasonWord, SLIDESHOW_MAX, subjectPx, videoFileName, type Box, type VideoSettings,
} from '../videoPlan';
import { fullSource } from './shareSave';
import { drawMark, fontsReady } from './shareDraw';
import type { CarouselMark } from './CarouselView';

/** The watermark on one video frame, at the frame's own size (the same call for the preview and the saved MP4). */
export function frameMark(mark: CarouselMark | null): ((ctx: OffscreenCanvasRenderingContext2D, width: number, height: number) => void) | undefined {
  if (!mark) return undefined;
  return (ctx, width, height) => { drawMark(ctx as unknown as CanvasRenderingContext2D, mark.mark, { x: 0, y: 0, width, height }, Math.min(width, height), mark.own); };
}

/** Whether this browser can encode the chosen shape as H.264 (checked before Save is offered). */
export async function videoSupport(shape: VideoShape): Promise<{ ok: true } | { ok: false; reason: string }> {
  const size = outputSizeFor(shape);
  try {
    const got = await detectVideoEncode({ width: size.width, height: size.height, fps: VIDEO_FPS });
    return got.supported ? { ok: true } : { ok: false, reason: got.reason };
  } catch {
    return { ok: false, reason: 'video.unsupported.noVideoEncoder' };
  }
}

/** A photo's subject as shares of its whole picture, only when the engine is reasonably sure of it. */
export function wholeSubject(photo: V3Photo): Box | null {
  const subject = refinedSubject(photo);
  return subject ? { x: subject.box.x, y: subject.box.y, w: subject.box.w, h: subject.box.h } : null;
}

/** The picks a slideshow uses: ready ones (edited, with a review picture), in order, at most SLIDESHOW_MAX. */
export function slideshowPicks(picks: readonly V3Photo[]): V3Photo[] {
  return picks.filter((p) => !!p.edit.afterUrl).slice(0, SLIDESHOW_MAX);
}

async function bitmapOf(url: string): Promise<ImageBitmap> {
  const response = await fetch(url);
  return createImageBitmap(await response.blob());
}

const sizeOf = (p: VideoPicture) => ({ width: p.width, height: p.height });

/** Words drawn on the video for a two-picture plan, in the session's language. */
export function planLabels(plan: VideoPlan): { a: string; b: string } | undefined {
  return plan.labels ? { a: T[labelWord(plan.labels.a)], b: T[labelWord(plan.labels.b)] } : undefined;
}

export interface VideoJobInput {
  /** The photo on screen (zoom, before and after, RAW vs Edit). */
  photo: V3Photo;
  /** The picks in order (slideshow). */
  picks: readonly V3Photo[];
  settings: VideoSettings;
  reducedMotion: boolean;
  /** Overlay rows already in words (the Formats overlay of "Your frame"); empty = none. */
  rows: string[];
  /** The Formats watermark, drawn on every frame when the setting is on. */
  mark?: CarouselMark | null;
}

/** Start the video as an engine job; returns the job id. Failures end the job with a reason, never silently. */
export function startVideoJob(engine: V3Engine, input: VideoJobInput): string {
  const { photo, picks, settings, reducedMotion, rows } = input;
  const mark = settings.mark ? input.mark ?? null : null;
  const kind = picturesFor(settings.style);
  const title = kind === 'picks' ? T.videoSlideshow : photo.name;
  return engine.startTask({
    kind: 'video',
    name: say('videoJobName', { name: title }),
    total: 1,
    run: async (report, signal) => {
      const fail = (message: string) => ({ failed: [{ id: photo.id, name: title, message }] });
      const owned: ImageBitmap[] = [];
      let detailId: string | null = null;
      try {
        let pictures: VideoPicture[];
        let sources: VideoSource[];
        if (kind === 'one') {
          const got = await fullSource(engine, photo);
          if ('reason' in got) return fail(got.reason);
          detailId = photo.id;
          owned.push(got.source.image);
          pictures = [got.source.image];
          const size = sizeOf(got.source.image);
          sources = [{ ...size, subject: subjectPx(got.base.subject, size) }];
        } else if (kind === 'two') {
          if (!photo.edit.beforeUrl || !photo.edit.afterUrl) return fail('videoErrNeedsEdit');
          const before = await bitmapOf(photo.edit.beforeUrl);
          owned.push(before);
          const after = await bitmapOf(photo.edit.afterUrl);
          owned.push(after);
          pictures = [before, after];
          const subject = subjectPx(wholeSubject(photo), sizeOf(after));
          sources = pictures.map((p) => ({ ...sizeOf(p), subject }));
        } else {
          const list = slideshowPicks(picks);
          pictures = [];
          sources = [];
          for (const pick of list) {
            if (signal.aborted) return fail('videoErrCancelled');
            const bitmap = await bitmapOf(pick.edit.afterUrl!);
            owned.push(bitmap);
            pictures.push(bitmap);
            sources.push({ ...sizeOf(bitmap), subject: subjectPx(wholeSubject(pick), sizeOf(bitmap)) });
          }
        }
        if (signal.aborted) return fail('videoErrCancelled');
        const plan = planFor(settings, sources, { reducedMotion, overlayRows: rows.length, rawSide: rawSideOf(photo) });
        if (!plan.ok) return fail(reasonWord(plan.reason));
        report(0, plan.frameCount);
        if (mark) await fontsReady([{ overlay: { on: false, at: 'centre', rows: [] }, watermark: mark.mark, border: { kind: 'none', width: 0 } }]);
        const result = await renderVideo({
          plan, pictures, labels: planLabels(plan), overlayRows: settings.overlayEnd ? rows : [], decorate: frameMark(mark),
          onProgress: (p) => report(p.done, p.total), signal,
        });
        if (!result.ok) return fail(reasonWord(result.reason));
        const saved = await saveOneFile(new Blob([result.mp4 as BlobPart], { type: result.mimeType }), videoFileName(kind === 'picks' ? 'picks' : photo.name, settings))
          .catch(() => null);
        if (saved === null) return fail('videoErrFailed');
        // Said to be saved only once the file was written (desktop) or handed to the browser, and where.
        return saved.saved ? { failed: [], saved: { count: 1, where: saved.where } } : fail('videoErrCancelled');
      } finally {
        for (const bitmap of owned) bitmap.close();
        if (detailId) engine.cancelDetail(detailId);
      }
    },
  });
}

/** A planned frame moved onto the preview's pictures (the plan's crops are in the saved pictures' pixels). */
export function previewFrame(frame: VideoFramePlan, map: (source: number, crop: Rect) => Rect): VideoFramePlan {
  return { ...frame, a: { ...frame.a, crop: map(frame.a.source, frame.a.crop) }, ...(frame.b ? { b: { ...frame.b, crop: map(frame.b.source, frame.b.crop) } } : {}) };
}

/** Draw one preview frame with the renderer's own drawing (the saved video is drawn by the very same function). */
export function drawPreview(
  ctx: CanvasRenderingContext2D, plan: VideoPlan, index: number, pictures: CanvasImageSource[], map: (source: number, crop: Rect) => Rect,
  rows: string[], width: number, height: number, mark: CarouselMark | null = null,
) {
  const frame = plan.frames[Math.max(0, Math.min(plan.frames.length - 1, index))];
  if (!frame) return;
  drawFrame(ctx as unknown as OffscreenCanvasRenderingContext2D, previewFrame(frame, map), pictures, width, height, { labels: planLabels(plan), overlayRows: rows, decorate: frameMark(mark) });
}
