/**
 * Share › Video: draws each planned frame (src/core/videoMotion.ts) on an OffscreenCanvas and feeds the H.264 encoder.
 *
 * Reads decoded pictures only (ImageBitmap or RGBA pixels). Originals are never touched or written. Offline: no network.
 * Text drawn on the video (labels, overlay rows) is passed in already localised by the caller; nothing user-visible here.
 */
import type { Rect, VideoFramePlan, VideoNotice, VideoPlan } from '../core/videoMotion';
import { createMp4Encoder, detectVideoEncode, VideoEncodeFailure, type Mp4Encoder, type VideoEncodeError, type VideoUnsupportedReason } from './videoEncode';

export interface RgbaSource { width: number; height: number; data: Uint8ClampedArray }
export type VideoPicture = ImageBitmap | RgbaSource;

export interface RenderVideoOptions {
  plan: VideoPlan;
  /** In the plan's source order. */
  pictures: VideoPicture[];
  /** Localised text for picture a and picture b labels (two-picture styles), drawn top-left and top-right. */
  labels?: { a: string; b: string };
  /** Localised overlay rows, shown when the plan's overlay opacity rises at the end. */
  overlayRows?: string[];
  /**
   * Drawn last on every frame at the video's own size (a watermark, the same one the photos carry), so the preview and
   * the saved file show it alike. Never draws pictures: those come from the plan only.
   */
  decorate?: (ctx: OffscreenCanvasRenderingContext2D, width: number, height: number) => void;
  onProgress?: (p: { done: number; total: number }) => void;
  signal?: AbortSignal;
  bitrate?: number;
}

export type RenderVideoResult =
  | { ok: true; mp4: Uint8Array; mimeType: 'video/mp4'; codec: string; width: number; height: number; frames: number; durationSeconds: number; notices: VideoNotice[] }
  | { ok: false; reason: VideoUnsupportedReason | VideoEncodeError | 'video.error.cancelled' | 'video.error.missingPicture' | 'video.error.pictureSizeMismatch' };

type Ctx = OffscreenCanvasRenderingContext2D;

function abortError(): DOMException { return new DOMException('Cancelled', 'AbortError'); }

async function toDrawable(p: VideoPicture): Promise<CanvasImageSource> {
  if ('data' in p) {
    const canvas = new OffscreenCanvas(p.width, p.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new VideoEncodeFailure('video.error.encoderFailed', '2d context');
    ctx.putImageData(new ImageData(new Uint8ClampedArray(p.data), p.width, p.height), 0, 0);
    return canvas;
  }
  return p;
}

function drawCrop(ctx: Ctx, img: CanvasImageSource, crop: Rect, w: number, h: number) {
  ctx.drawImage(img, crop.x, crop.y, crop.width, crop.height, 0, 0, w, h);
}

/** A plain text label on a dark band: readable on any picture, not a colour-only cue. */
function drawLabel(ctx: Ctx, text: string, align: 'left' | 'right', w: number, h: number) {
  const size = Math.round(h * 0.024);
  const pad = Math.round(size * 0.6);
  ctx.save();
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  const tw = ctx.measureText(text).width;
  const x = align === 'left' ? pad : w - pad - tw - pad * 2;
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(x, pad, tw + pad * 2, size + pad);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, x + pad, pad + pad / 2);
  ctx.restore();
}

function drawOverlay(ctx: Ctx, rows: string[], opacity: number, w: number, h: number) {
  if (!rows.length || opacity <= 0) return;
  const size = Math.round(h * 0.03);
  const line = Math.round(size * 1.4);
  const pad = Math.round(size * 0.9);
  const bandH = rows.length * line + pad * 2;
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(0, h - bandH, w, bandH);
  ctx.fillStyle = '#ffffff';
  ctx.font = `500 ${size}px system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  rows.forEach((row, i) => ctx.fillText(row, pad, h - bandH + pad + i * line, w - pad * 2));
  ctx.restore();
}

/** Draw one planned frame. Exported for tests and for a still preview in the UI. */
export function drawFrame(ctx: Ctx, frame: VideoFramePlan, pictures: CanvasImageSource[], w: number, h: number, opts: Pick<RenderVideoOptions, 'labels' | 'overlayRows' | 'decorate'> = {}) {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  drawCrop(ctx, pictures[frame.a.source], frame.a.crop, w, h);
  if (frame.b && frame.blend !== 'none' && frame.mix > 0) {
    if (frame.blend === 'crossfade') {
      ctx.globalAlpha = frame.mix;
      drawCrop(ctx, pictures[frame.b.source], frame.b.crop, w, h);
      ctx.globalAlpha = 1;
    } else {
      // Wipe: picture b is revealed from the left; a thin light divider marks the edge.
      const edge = Math.round(w * frame.mix);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, edge, h); ctx.clip();
      drawCrop(ctx, pictures[frame.b.source], frame.b.crop, w, h);
      ctx.restore();
      if (frame.mix < 1) { ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fillRect(Math.max(0, edge - 1), 0, 2, h); }
    }
  }
  if (opts.labels && frame.b) {
    // Label what is on screen: a until the change, b once it is complete; both while wiping.
    if (frame.blend === 'wipe' && frame.mix > 0 && frame.mix < 1) { drawLabel(ctx, opts.labels.b, 'left', w, h); drawLabel(ctx, opts.labels.a, 'right', w, h); }
    else drawLabel(ctx, frame.mix >= 0.5 ? opts.labels.b : opts.labels.a, 'left', w, h);
  }
  drawOverlay(ctx, opts.overlayRows ?? [], frame.overlayOpacity, w, h);
  if (opts.decorate) { ctx.save(); opts.decorate(ctx, w, h); ctx.restore(); }
}

/**
 * Check the pictures against the plan before anything is drawn. Each picture must be exactly the size the plan's crops
 * were made for: a larger decode (say full resolution against a plan made from preview sizes) would otherwise put every
 * crop on the wrong, mis-scaled region with no error. Returns null when the pictures fit the plan.
 */
export function checkVideoPictures(plan: VideoPlan, pictures: readonly (VideoPicture | undefined)[]): 'video.error.missingPicture' | 'video.error.pictureSizeMismatch' | null {
  const needed = new Set<number>(plan.sources.map((_, i) => i));
  for (const f of plan.frames) { needed.add(f.a.source); if (f.b) needed.add(f.b.source); }
  for (const i of needed) if (!pictures[i] || !plan.sources[i]) return 'video.error.missingPicture';
  for (const i of needed) {
    const p = pictures[i]!, s = plan.sources[i];
    if (p.width !== s.width || p.height !== s.height) return 'video.error.pictureSizeMismatch';
  }
  return null;
}

export async function renderVideo(options: RenderVideoOptions): Promise<RenderVideoResult> {
  const { plan, signal } = options;
  const pictureProblem = checkVideoPictures(plan, options.pictures);
  if (pictureProblem) return { ok: false, reason: pictureProblem };
  if (typeof OffscreenCanvas !== 'function') return { ok: false, reason: 'video.unsupported.noOffscreenCanvas' };
  const settings = { width: plan.output.width, height: plan.output.height, fps: plan.fps, bitrate: options.bitrate };
  const support = await detectVideoEncode(settings);
  if (!support.supported) return { ok: false, reason: support.reason };

  let encoder: Mp4Encoder | undefined;
  const onAbort = () => encoder?.close();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal?.aborted) throw abortError();
    const drawables = await Promise.all(options.pictures.map(toDrawable));
    const { width: w, height: h } = plan.output;
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d', { alpha: false }) as Ctx | null;
    if (!ctx) throw new VideoEncodeFailure('video.error.encoderFailed', '2d context');
    encoder = createMp4Encoder(settings, support);
    const total = plan.frames.length;
    options.onProgress?.({ done: 0, total });
    for (const frame of plan.frames) {
      if (signal?.aborted) throw abortError();
      drawFrame(ctx, frame, drawables, w, h, options);
      await encoder.addFrame(canvas, frame.index);
      options.onProgress?.({ done: frame.index + 1, total });
    }
    if (signal?.aborted) throw abortError();
    const mp4 = await encoder.finish();
    return { ok: true, mp4, mimeType: 'video/mp4', codec: support.codec, width: w, height: h, frames: total, durationSeconds: total / plan.fps, notices: plan.notices };
  } catch (error) {
    encoder?.close();
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) return { ok: false, reason: 'video.error.cancelled' };
    if (error instanceof VideoEncodeFailure) return { ok: false, reason: error.reason };
    return { ok: false, reason: 'video.error.encoderFailed' };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}
