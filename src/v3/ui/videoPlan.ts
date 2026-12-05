/**
 * Share › Video (owner-approved wireframes, 30 Nov 2026): the glue between the Video tab and the reviewed motion engine
 * (src/core/videoMotion.ts), as pure maths so the preview and the saved MP4 use the same plan. No DOM, unit-tested.
 *
 * - the person's settings (style, shape, length, movement, end rows, the ▶ card on the Formats canvas, start and end
 *   boxes) and how a change resets what no longer fits (a new style or shape starts from the planned boxes again);
 * - which pictures a style needs and what the "RAW" side of RAW vs Edit really is (never called a RAW decode unless
 *   it came from the sensor);
 * - the start and end boxes as shares of the picture, moved and resized by pointer or keyboard, always the shape's
 *   aspect and inside the picture; the engine corrects them to its rules (never enlarged, subject kept whole);
 * - engine notice and error keys to the V3 words (an unknown key is never shown as code).
 */
import {
  planVideo, VIDEO_MAX_SECONDS, VIDEO_MIN_SECONDS,
  type RawSideSource, type Rect, type Size, type VideoEasing, type VideoNotice, type VideoPlan, type VideoPlanResult,
  type VideoShape, type VideoSource, type VideoStyle,
} from '../../core/videoMotion';
import type { shareVideo } from '../../i18n/areas/v3/shareVideo';

export type VideoWord = keyof typeof shareVideo;
export type VideoChoice = 'zoomIn' | 'zoomOut' | 'beforeAfter' | 'rawVsEdit' | 'picksSlideshow';
export type VideoBlendChoice = 'wipe' | 'crossfade';

/** A box as shares (0–1) of the picture the plan is made on. */
export interface Box { x: number; y: number; w: number; h: number }

export interface VideoSettings {
  style: VideoChoice;
  /** Before and after only. */
  blend: VideoBlendChoice;
  shape: VideoShape;
  seconds: number;
  easing: VideoEasing;
  overlayEnd: boolean;
  onFormats: boolean;
  /** Zoom styles: the person's own start and end boxes; null = as planned. */
  start: Box | null;
  end: Box | null;
  /** "Add my watermark": the Formats watermark on every frame. */
  mark?: boolean;
}

export const VIDEO_CHOICES: readonly VideoChoice[] = ['zoomIn', 'zoomOut', 'beforeAfter', 'rawVsEdit', 'picksSlideshow'];
export const VIDEO_SHAPES: readonly VideoShape[] = ['9:16', '4:5', '1:1', '16:9'];
/** The slideshow uses at most this many picks, best first, so a phone never holds dozens of pictures at once. */
export const SLIDESHOW_MAX = 12;

export const DEFAULT_VIDEO: VideoSettings = {
  style: 'zoomIn', blend: 'wipe', shape: '9:16', seconds: 8, easing: 'calm', overlayEnd: true, onFormats: false, start: null, end: null,
};

export const CHOICE_WORDS: Record<VideoChoice, { label: VideoWord; short: VideoWord; hint: VideoWord }> = {
  zoomIn: { label: 'videoZoomIn', short: 'videoZoomInShort', hint: 'videoZoomInHint' },
  zoomOut: { label: 'videoZoomOut', short: 'videoZoomOutShort', hint: 'videoZoomOutHint' },
  beforeAfter: { label: 'videoBeforeAfter', short: 'videoBeforeAfterShort', hint: 'videoBeforeAfterHint' },
  rawVsEdit: { label: 'videoRawVsEdit', short: 'videoRawVsEdit', hint: 'videoRawVsEditHint' },
  picksSlideshow: { label: 'videoSlideshow', short: 'videoSlideshowShort', hint: 'videoSlideshowHint' },
};

export const isZoom = (style: VideoChoice) => style === 'zoomIn' || style === 'zoomOut';

/** One photo, two pictures of the same photo (before, then after), or several picks. */
export function picturesFor(style: VideoChoice): 'one' | 'two' | 'picks' {
  return isZoom(style) ? 'one' : style === 'picksSlideshow' ? 'picks' : 'two';
}

export function engineStyle(settings: Pick<VideoSettings, 'style' | 'blend'>): VideoStyle {
  if (settings.style === 'beforeAfter') return settings.blend === 'crossfade' ? 'beforeAfterCrossfade' : 'beforeAfterWipe';
  return settings.style;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Apply a change; a new style or shape drops the boxes (they belonged to the old plan), seconds stay 6–15 whole. */
export function changeVideo(settings: VideoSettings, patch: Partial<VideoSettings>): VideoSettings {
  const next = { ...settings, ...patch };
  next.seconds = Math.round(clamp(Number.isFinite(next.seconds) ? next.seconds : DEFAULT_VIDEO.seconds, VIDEO_MIN_SECONDS, VIDEO_MAX_SECONDS));
  if ((patch.style !== undefined && patch.style !== settings.style) || (patch.shape !== undefined && patch.shape !== settings.shape)) {
    if (!('start' in patch)) next.start = null;
    if (!('end' in patch)) next.end = null;
  }
  return next;
}

/**
 * What the first picture of RAW vs Edit really is. Only pictures developed from the sensor data are a RAW decode; a
 * RAW shown from its embedded preview is the camera's preview; anything else is the original, said plainly.
 */
export function rawSideOf(photo: { kind: string; edit: { fromSensor: boolean } }): RawSideSource {
  if (photo.edit.fromSensor) return 'rawDecode';
  return photo.kind === 'raw' ? 'embeddedPreview' : 'unknown';
}

export const toPx = (box: Box, size: Size): Rect => ({ x: box.x * size.width, y: box.y * size.height, width: box.w * size.width, height: box.h * size.height });
export const toBox = (rect: Rect, size: Size): Box => ({ x: rect.x / size.width, y: rect.y / size.height, w: rect.width / size.width, h: rect.height / size.height });

/** A subject given as shares of the picture, in that picture's pixels (none when there is no sure subject). */
export function subjectPx(subject: Box | null | undefined, size: Size): Rect | undefined {
  return subject && subject.w > 0 && subject.h > 0 ? toPx(subject, size) : undefined;
}

export interface PlanOptions {
  reducedMotion: boolean;
  /** How many overlay rows the end shows (0 = none, whatever the setting). */
  overlayRows: number;
  rawSide?: RawSideSource;
}

/** The engine's plan for these settings and pictures (the very plan both the preview and the saved file use). */
export function planFor(settings: VideoSettings, sources: VideoSource[], options: PlanOptions): VideoPlanResult {
  const size = sources[0];
  const zoom = isZoom(settings.style) && !!size;
  return planVideo({
    style: engineStyle(settings), shape: settings.shape, durationSeconds: settings.seconds, easing: settings.easing, sources,
    reducedMotion: options.reducedMotion,
    overlayRows: settings.overlayEnd ? Math.max(0, Math.round(options.overlayRows)) : 0,
    ...(settings.style === 'rawVsEdit' ? { rawSide: options.rawSide ?? 'unknown' } : {}),
    ...(zoom && settings.start ? { start: toPx(settings.start, size) } : {}),
    ...(zoom && settings.end ? { end: toPx(settings.end, size) } : {}),
  });
}

/** The first and last crops of a single-picture plan, as boxes (what the Start frame view draws). */
export function planBoxes(plan: VideoPlan): { start: Box; end: Box } | null {
  const first = plan.frames[0], last = plan.frames[plan.frames.length - 1];
  if (!first || !last) return null;
  const size = plan.sources[first.a.source];
  if (!size) return null;
  return { start: toBox(first.a.crop, size), end: toBox(last.a.crop, size) };
}

const MIN_BOX = 0.05;

/** Keep a box inside the picture. */
export function containBox(box: Box): Box {
  const w = clamp(box.w, MIN_BOX, 1), h = clamp(box.h, MIN_BOX, 1);
  return { x: clamp(box.x, 0, 1 - w), y: clamp(box.y, 0, 1 - h), w, h };
}

export function moveBox(box: Box, dx: number, dy: number): Box {
  return containBox({ ...box, x: box.x + dx, y: box.y + dy });
}

/** How near (share of the frame) a dragged box's edge or centre must be to a guide to be drawn to it. */
export const BOX_SNAP = 0.02;

/**
 * Snap a dragged box to the frame's edges, its centre lines and the thirds (V2's canvas guides). Returns the box and
 * which guides caught it (for drawing); `free` (Alt held) leaves it exactly where it is.
 */
export function snapBox(box: Box, free = false): { box: Box; x: number | null; y: number | null } {
  if (free) return { box, x: null, y: null };
  const pull = (lo: number, size: number) => {
    const marks = [0, 1 / 3, 0.5, 2 / 3, 1];
    let best: { d: number; shift: number; at: number } | null = null;
    for (const point of [lo, lo + size / 2, lo + size]) {
      for (const at of marks) {
        const d = Math.abs(point - at);
        if (d <= BOX_SNAP && (!best || d < best.d)) best = { d, shift: at - point, at };
      }
    }
    return best;
  };
  const px = pull(box.x, box.w), py = pull(box.y, box.h);
  return { box: containBox({ ...box, x: box.x + (px?.shift ?? 0), y: box.y + (py?.shift ?? 0) }), x: px?.at ?? null, y: py?.at ?? null };
}

/**
 * Resize round the centre by `factor`, keeping the box's own aspect (so it stays the video's shape) and inside the
 * picture: a box that would not fit is made as large as fits, never stretched.
 */
export function resizeBox(box: Box, factor: number): Box {
  if (!(factor > 0)) return box;
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  let w = box.w * factor, h = box.h * factor;
  const limit = Math.min(1 / w, 1 / h, 1);
  if (limit < 1) { w *= limit; h *= limit; }
  const floor = Math.max(MIN_BOX / w, MIN_BOX / h, 1);
  if (floor > 1) { w *= floor; h *= floor; }
  return containBox({ x: cx - w / 2, y: cy - h / 2, w, h });
}

/**
 * Where a crop made on the plan's picture lies in another picture of the same scene: `inner` is the plan picture's
 * place (shares) in `image` (for example the base frame inside the whole review preview). For the preview only.
 */
export function cropInImage(crop: Rect, planSize: Size, inner: { x0: number; y0: number; x1: number; y1: number }, image: Size): Rect {
  const sx = (inner.x1 - inner.x0) * image.width / planSize.width, sy = (inner.y1 - inner.y0) * image.height / planSize.height;
  return { x: inner.x0 * image.width + crop.x * sx, y: inner.y0 * image.height + crop.y * sy, width: crop.width * sx, height: crop.height * sy };
}

export const NOTICE_WORDS: Record<VideoNotice, VideoWord> = {
  'video.notice.zoomLimitedByResolution': 'videoNoticeZoomLimited',
  'video.notice.littleRoomToZoom': 'videoNoticeLittleRoom',
  'video.notice.outputReducedToPhotoSize': 'videoNoticeSmaller',
  'video.notice.noSubjectUsingCentre': 'videoNoticeNoSubject',
  'video.notice.reducedMotionCrossfade': 'videoNoticeReducedMotion',
  'video.notice.subjectLargerThanShape': 'videoNoticeSubjectLarge',
};

const LABEL_WORDS: Record<string, VideoWord> = {
  'video.label.before': 'videoLabelBefore', 'video.label.after': 'videoLabelAfter', 'video.label.rawDecode': 'videoLabelRaw',
  'video.label.cameraPreview': 'videoLabelCamera', 'video.label.originalUnknown': 'videoLabelOriginal', 'video.label.edit': 'videoLabelEdit',
};
export const labelWord = (key: string): VideoWord => LABEL_WORDS[key] ?? 'videoLabelOriginal';

/** Any engine or renderer failure key, in plain words. */
export function reasonWord(reason: string): VideoWord {
  if (reason.startsWith('video.unsupported.')) return 'videoNoEncoder';
  if (reason === 'video.error.cancelled') return 'videoErrCancelled';
  if (reason === 'video.error.tooLarge') return 'videoErrTooLarge';
  if (reason === 'video.error.missingPicture' || reason === 'video.error.pictureSizeMismatch') return 'videoErrPictures';
  if (reason === 'video.error.needsTwoPicks') return 'videoErrNeedsEdit';
  if (reason === 'msgShareNeedsEdit') return 'videoErrNeedsEdit';
  return 'videoErrFailed';
}

/** "SYNTH_1-inflight-video-zoomIn-9x16.mp4", never clashing with a name already used in this save. */
export function videoFileName(photoName: string, settings: Pick<VideoSettings, 'style' | 'shape'>, used: Set<string> = new Set()): string {
  const dot = photoName.lastIndexOf('.');
  const stem = (dot > 0 ? photoName.slice(0, dot) : photoName).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_') || 'photo';
  const base = `${stem}-inflight-video-${settings.style}-${settings.shape.replace(':', 'x')}`;
  let name = `${base}.mp4`;
  for (let n = 2; used.has(name); n += 1) name = `${base}-${n}.mp4`;
  used.add(name);
  return name;
}
