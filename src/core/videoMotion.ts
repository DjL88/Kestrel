/**
 * Share › Video motion paths: pure maths, no DOM.
 *
 * Given one or more photo sizes, an output shape, an optional subject box and a style, this plans every frame of a short
 * silent video: which crop of which photo is shown, and how two pictures mix (wipe position or crossfade weight).
 *
 * Rules kept here (and unit-tested):
 * - A crop is never smaller than the output size, so pixels are never enlarged. When that limits a zoom, or the photo is
 *   smaller than the chosen shape's output, the plan says so in `notices` (and lowers the output size, never upsizes).
 * - The subject box stays wholly inside every crop that shows it.
 * - Reduced motion: no zoom, pan or wipe. Still crops joined by a gentle crossfade.
 * - Strings are message keys, never user-visible text.
 */

/** 16:9 is landscape (YouTube, a TV, a website); the others are portrait or square. */
export type VideoShape = '9:16' | '4:5' | '1:1' | '16:9';
export type VideoStyle = 'zoomIn' | 'zoomOut' | 'beforeAfterWipe' | 'beforeAfterCrossfade' | 'rawVsEdit' | 'picksSlideshow';
export type VideoEasing = 'calm' | 'lively';
/** What the "RAW" side of RAW vs Edit really is. Unknown stays unknown: it is never labelled as a RAW decode. */
export type RawSideSource = 'rawDecode' | 'embeddedPreview' | 'unknown';

export interface Size { width: number; height: number }
export interface Rect { x: number; y: number; width: number; height: number }

export interface VideoSource extends Size {
  /** Subject box in this photo's pixels. */
  subject?: Rect;
}

export interface VideoPlanInput {
  style: VideoStyle;
  shape: VideoShape;
  /** 6–15 s. */
  durationSeconds: number;
  easing: VideoEasing;
  /**
   * Zoom styles: one photo. Before → after and RAW vs Edit: two pictures of the same size (before/RAW first, after/edit
   * second). Picks slideshow: two or more photos.
   */
  sources: VideoSource[];
  /** Zoom styles: override the planned start and/or end crop (photo pixels). They are corrected to the rules above. */
  start?: Rect;
  end?: Rect;
  reducedMotion?: boolean;
  /** Number of overlay rows shown at the end (0 = none). */
  overlayRows?: number;
  /** RAW vs Edit: what the first picture actually is. */
  rawSide?: RawSideSource;
  /** Output long edge in pixels (default 1920 for 9:16, 1350 for 4:5, 1080 for 1:1). Must be even. */
  outputLongEdge?: number;
}

export type VideoBlend = 'none' | 'crossfade' | 'wipe';

export interface FrameLayer { source: number; crop: Rect }

export interface VideoFramePlan {
  index: number;
  timeSeconds: number;
  /** Always drawn. */
  a: FrameLayer;
  /** Drawn over `a` when `blend` is not 'none'. */
  b?: FrameLayer;
  blend: VideoBlend;
  /** Crossfade: opacity of `b` (0–1). Wipe: fraction of the width, from the left, that shows `b` (0–1). */
  mix: number;
  /** Opacity of the overlay rows (0 until the end section). */
  overlayOpacity: number;
}

export type VideoNotice =
  | 'video.notice.zoomLimitedByResolution'
  | 'video.notice.littleRoomToZoom'
  | 'video.notice.outputReducedToPhotoSize'
  | 'video.notice.noSubjectUsingCentre'
  | 'video.notice.reducedMotionCrossfade'
  /** The subject is wider (or taller) than any crop of the chosen shape, so it cannot be kept wholly in frame. */
  | 'video.notice.subjectLargerThanShape';

export type VideoLabelKey = 'video.label.before' | 'video.label.after' | 'video.label.rawDecode' | 'video.label.cameraPreview'
  | 'video.label.originalUnknown' | 'video.label.edit';

export interface VideoPlan {
  ok: true;
  output: Size;
  fps: number;
  frameCount: number;
  durationSeconds: number;
  frames: VideoFramePlan[];
  /** Width and height of each source picture the crops were planned against, by source index. The renderer refuses pictures of any other size. */
  sources: Size[];
  notices: VideoNotice[];
  /** Labels to draw on picture a and picture b (two-picture styles only). */
  labels?: { a: VideoLabelKey; b: VideoLabelKey };
}

export type VideoPlanError =
  | 'video.error.durationOutOfRange'
  | 'video.error.noSource'
  | 'video.error.needsTwoPictures'
  | 'video.error.picturesDifferInSize'
  | 'video.error.needsTwoPicks'
  | 'video.error.badSize'
  | 'video.error.badOutputSize';

export type VideoPlanResult = VideoPlan | { ok: false; reason: VideoPlanError };

export const VIDEO_FPS = 30;
export const VIDEO_MIN_SECONDS = 6;
export const VIDEO_MAX_SECONDS = 15;

const DEFAULT_LONG_EDGE: Record<VideoShape, number> = { '9:16': 1920, '4:5': 1350, '1:1': 1080, '16:9': 1920 };
const SHAPE_RATIO: Record<VideoShape, [number, number]> = { '9:16': [9, 16], '4:5': [4, 5], '1:1': [1, 1], '16:9': [16, 9] };
/** Width ÷ height of a video shape. */
export const shapeRatio = (shape: VideoShape) => SHAPE_RATIO[shape][0] / SHAPE_RATIO[shape][1];
/** How much room the subject is given in a tight zoom crop (subject fills 1 / this of the crop's limiting side). */
const SUBJECT_PADDING = 1.4;
/** Seconds the overlay rows take at the end, fade included. */
const OVERLAY_SECONDS = 2;
const OVERLAY_FADE_SECONDS = 0.5;
/** Picks slideshow: gentle drift (crop shrinks to 1 / this) when motion is allowed. */
const SLIDESHOW_DRIFT = 1.08;

// ---------------------------------------------------------------------------------------------------------------------
// Easing

export function ease(kind: VideoEasing, t: number): number {
  const x = Math.min(1, Math.max(0, t));
  if (kind === 'calm') return 0.5 - 0.5 * Math.cos(Math.PI * x); // ease-in-out sine: slow start and stop
  // Lively: ease-in-out quint, quicker through the middle. No overshoot, so crops never leave their bounds.
  return x < 0.5 ? 16 * x ** 5 : 1 - (-2 * x + 2) ** 5 / 2;
}

// ---------------------------------------------------------------------------------------------------------------------
// Geometry

const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

export function outputSizeFor(shape: VideoShape, longEdge = DEFAULT_LONG_EDGE[shape]): Size {
  const [w, h] = SHAPE_RATIO[shape];
  // A landscape shape's long edge is its width (16:9 at 1920 is 1920 × 1080).
  if (w > h) { const width = even(longEdge); return { width, height: even((width * h) / w) }; }
  const height = even(longEdge);
  return { width: even((height * w) / h), height };
}

/** The largest crop of the output's aspect that fits in the photo. */
export function largestCrop(photo: Size, aspect: number): Size {
  return photo.width / photo.height > aspect
    ? { width: photo.height * aspect, height: photo.height }
    : { width: photo.width, height: photo.width / aspect };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function validRect(r: Rect | undefined, photo: Size): r is Rect {
  return !!r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0
    && r.x >= 0 && r.y >= 0 && r.x + r.width <= photo.width + 1e-6 && r.y + r.height <= photo.height + 1e-6;
}

/** Smallest crop width allowed: never below the output (no enlarging) and wide/tall enough to hold the subject. */
function minCropWidth(output: Size, aspect: number, subject?: Rect): number {
  let w = output.width;
  if (subject) w = Math.max(w, subject.width, subject.height * aspect);
  return w;
}

/**
 * Place a crop of `width` (aspect fixed) centred as near `centre` as the rules allow: inside the photo and, when a subject
 * is given, wholly containing it. Width is clamped to [minWidth, maxWidth] first.
 */
export function placeCrop(photo: Size, aspect: number, width: number, centre: { x: number; y: number }, subject: Rect | undefined, minWidth: number): Rect {
  const maxW = largestCrop(photo, aspect).width;
  const w = clamp(width, Math.min(minWidth, maxW), maxW);
  const h = w / aspect;
  let xLo = 0, xHi = photo.width - w, yLo = 0, yHi = photo.height - h;
  if (subject) {
    xLo = Math.max(xLo, subject.x + subject.width - w); xHi = Math.min(xHi, subject.x);
    yLo = Math.max(yLo, subject.y + subject.height - h); yHi = Math.min(yHi, subject.y);
  }
  // With w ≥ the subject and the subject inside the photo, the ranges are never empty; guard against rounding anyway.
  const x = xLo <= xHi ? clamp(centre.x - w / 2, xLo, xHi) : clamp(centre.x - w / 2, 0, Math.max(0, photo.width - w));
  const y = yLo <= yHi ? clamp(centre.y - h / 2, yLo, yHi) : clamp(centre.y - h / 2, 0, Math.max(0, photo.height - h));
  return { x, y, width: w, height: h };
}

const centreOf = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** Does the crop contain the rect (within a small rounding tolerance)? */
export function contains(crop: Rect, r: Rect, eps = 1e-6): boolean {
  return r.x >= crop.x - eps && r.y >= crop.y - eps && r.x + r.width <= crop.x + crop.width + eps && r.y + r.height <= crop.y + crop.height + eps;
}

// ---------------------------------------------------------------------------------------------------------------------
// Planning

interface ZoomPair { wide: Rect; tight: Rect }

function zoomPair(photo: Size, aspect: number, output: Size, subject: Rect | undefined, notices: Set<VideoNotice>): ZoomPair {
  const max = largestCrop(photo, aspect);
  const target = subject ?? { x: photo.width / 2 - max.width / 8, y: photo.height / 2 - max.height / 8, width: max.width / 4, height: max.height / 4 };
  const minW = minCropWidth(output, aspect, subject);
  const wanted = Math.max(target.width, target.height * aspect) * SUBJECT_PADDING;
  if (wanted < output.width) notices.add('video.notice.zoomLimitedByResolution');
  const c = centreOf(target);
  const tight = placeCrop(photo, aspect, Math.max(wanted, minW), c, subject, minW);
  const wide = placeCrop(photo, aspect, max.width, c, subject, minW);
  if (wide.width / tight.width < 1.1) notices.add('video.notice.littleRoomToZoom');
  return { wide, tight };
}

function interpolateCrop(photo: Size, aspect: number, from: Rect, to: Rect, k: number, subject: Rect | undefined, minW: number): Rect {
  // Size moves geometrically so the zoom feels even; the centre moves linearly.
  const width = from.width * (to.width / from.width) ** k;
  const cf = centreOf(from), ct = centreOf(to);
  return placeCrop(photo, aspect, width, { x: cf.x + (ct.x - cf.x) * k, y: cf.y + (ct.y - cf.y) * k }, subject, minW);
}

function overlayOpacityAt(t: number, duration: number, rows: number): number {
  if (rows <= 0) return 0;
  const start = duration - OVERLAY_SECONDS;
  return clamp((t - start) / OVERLAY_FADE_SECONDS, 0, 1);
}

export function planVideo(input: VideoPlanInput): VideoPlanResult {
  const { style, shape, easing } = input;
  const duration = input.durationSeconds;
  if (!Number.isFinite(duration) || duration < VIDEO_MIN_SECONDS || duration > VIDEO_MAX_SECONDS) return { ok: false, reason: 'video.error.durationOutOfRange' };
  const sources = input.sources ?? [];
  if (!sources.length) return { ok: false, reason: 'video.error.noSource' };
  if (sources.some((s) => !(s.width > 0 && s.height > 0 && Number.isFinite(s.width) && Number.isFinite(s.height)))) return { ok: false, reason: 'video.error.badSize' };
  const twoPicture = style === 'beforeAfterWipe' || style === 'beforeAfterCrossfade' || style === 'rawVsEdit';
  if (twoPicture) {
    if (sources.length < 2) return { ok: false, reason: 'video.error.needsTwoPictures' };
    if (sources[0].width !== sources[1].width || sources[0].height !== sources[1].height) return { ok: false, reason: 'video.error.picturesDifferInSize' };
  }
  if (style === 'picksSlideshow' && sources.length < 2) return { ok: false, reason: 'video.error.needsTwoPicks' };
  if (input.outputLongEdge !== undefined && !(Number.isInteger(input.outputLongEdge) && input.outputLongEdge >= 2)) return { ok: false, reason: 'video.error.badOutputSize' };

  const notices = new Set<VideoNotice>();
  const reduced = !!input.reducedMotion;
  const used = style === 'picksSlideshow' ? sources : sources.slice(0, twoPicture ? 2 : 1);
  let output = outputSizeFor(shape, input.outputLongEdge);
  const aspect = output.width / output.height;
  // Never enlarge: if even the largest crop of some photo is smaller than the output, lower the output to fit it.
  const smallest = Math.min(...used.map((s) => largestCrop(s, aspect).width));
  if (smallest < output.width) {
    const scale = smallest / output.width;
    output = { width: even(output.width * scale), height: even(output.height * scale) };
    notices.add('video.notice.outputReducedToPhotoSize');
  }
  const cropAspect = aspect; // crops keep the shape's exact aspect; the encoder scales to `output` (always down or 1:1)

  const subjects = used.map((s) => (validRect(s.subject, s) ? s.subject : undefined));
  if (style !== 'picksSlideshow' && !subjects[0]) notices.add('video.notice.noSubjectUsingCentre');
  used.forEach((s, i) => { if (subjects[i] && minCropWidth(output, cropAspect, subjects[i]) > largestCrop(s, cropAspect).width + 1e-6) notices.add('video.notice.subjectLargerThanShape'); });

  const fps = VIDEO_FPS;
  const frameCount = Math.round(duration * fps);
  const overlayRows = Math.max(0, Math.floor(input.overlayRows ?? 0));
  // Motion finishes before the overlay rows appear, so text never sits on moving pictures.
  const motionEnd = overlayRows > 0 ? duration - OVERLAY_SECONDS : duration;
  const frames: VideoFramePlan[] = [];
  const at = (i: number) => i / fps;
  const progress = (t: number, from: number, to: number) => clamp((t - from) / Math.max(1e-9, to - from), 0, 1);

  if (style === 'zoomIn' || style === 'zoomOut') {
    const photo = used[0];
    const subject = subjects[0];
    const minW = minCropWidth(output, cropAspect, subject);
    const pair = zoomPair(photo, cropAspect, output, subject, notices);
    const fix = (r: Rect | undefined) => (r && validRect(r, photo) ? placeCrop(photo, cropAspect, Math.max(r.width, r.height * cropAspect), centreOf(r), subject, minW) : undefined);
    const from = fix(input.start) ?? (style === 'zoomIn' ? pair.wide : pair.tight);
    const to = fix(input.end) ?? (style === 'zoomIn' ? pair.tight : pair.wide);
    // A short hold at each end keeps it calm; Lively holds less.
    const hold = easing === 'calm' ? 0.6 : 0.3;
    for (let i = 0; i < frameCount; i++) {
      const t = at(i);
      const k = ease(easing, progress(t, hold, motionEnd - hold));
      const base: Omit<VideoFramePlan, 'a' | 'b' | 'blend' | 'mix'> = { index: i, timeSeconds: t, overlayOpacity: overlayOpacityAt(t, duration, overlayRows) };
      if (reduced) frames.push({ ...base, a: { source: 0, crop: from }, b: { source: 0, crop: to }, blend: 'crossfade', mix: k });
      else frames.push({ ...base, a: { source: 0, crop: interpolateCrop(photo, cropAspect, from, to, k, subject, minW) }, blend: 'none', mix: 0 });
    }
    if (reduced) notices.add('video.notice.reducedMotionCrossfade');
  } else if (twoPicture) {
    const photo = used[0];
    const subject = subjects[0];
    const minW = minCropWidth(output, cropAspect, subject);
    const max = largestCrop(photo, cropAspect);
    const crop = placeCrop(photo, cropAspect, max.width, subject ? centreOf(subject) : { x: photo.width / 2, y: photo.height / 2 }, subject, minW);
    const wantsWipe = style === 'beforeAfterWipe';
    const blend: VideoBlend = wantsWipe && !reduced ? 'wipe' : 'crossfade';
    if (wantsWipe && reduced) notices.add('video.notice.reducedMotionCrossfade');
    // Hold before, change, hold after: 30% / 40% / 30% of the motion time.
    const t0 = motionEnd * 0.3, t1 = motionEnd * 0.7;
    for (let i = 0; i < frameCount; i++) {
      const t = at(i);
      frames.push({ index: i, timeSeconds: t, a: { source: 0, crop }, b: { source: 1, crop }, blend, mix: ease(reduced ? 'calm' : easing, progress(t, t0, t1)), overlayOpacity: overlayOpacityAt(t, duration, overlayRows) });
    }
  } else {
    // Picks slideshow: equal time per pick, crossfades between them, a gentle drift towards each subject.
    const n = used.length;
    const fade = reduced ? 0.8 : easing === 'calm' ? 0.7 : 0.35;
    const slot = motionEnd / n;
    const slides = used.map((photo, s) => {
      const subject = subjects[s];
      const minW = minCropWidth(output, cropAspect, subject);
      const max = largestCrop(photo, cropAspect);
      const c = subject ? centreOf(subject) : { x: photo.width / 2, y: photo.height / 2 };
      const wide = placeCrop(photo, cropAspect, max.width, c, subject, minW);
      const near = placeCrop(photo, cropAspect, max.width / SLIDESHOW_DRIFT, c, subject, minW);
      return { photo, subject, minW, wide, near };
    });
    const cropAt = (s: number, t: number): Rect => {
      const sl = slides[s];
      if (reduced) return sl.wide;
      // Drift runs across the slide's whole visible time (including its fades), linear so the speed stays even.
      // The last slide's drift stops at motionEnd, so nothing moves under the overlay rows.
      const k = progress(t, s * slot - fade / 2, Math.min((s + 1) * slot + fade / 2, motionEnd));
      return interpolateCrop(sl.photo, cropAspect, sl.wide, sl.near, k, sl.subject, sl.minW);
    };
    for (let i = 0; i < frameCount; i++) {
      const t = at(i);
      const s = Math.min(n - 1, Math.floor(Math.min(t, motionEnd - 1e-9) / slot));
      const base = { index: i, timeSeconds: t, overlayOpacity: overlayOpacityAt(t, duration, overlayRows) };
      const nextStart = (s + 1) * slot;
      if (s < n - 1 && t > nextStart - fade / 2) {
        const mix = ease(reduced ? 'calm' : easing, progress(t, nextStart - fade / 2, nextStart + fade / 2));
        frames.push({ ...base, a: { source: s, crop: cropAt(s, t) }, b: { source: s + 1, crop: cropAt(s + 1, t) }, blend: 'crossfade', mix });
      } else if (s > 0 && t < s * slot + fade / 2) {
        const mix = ease(reduced ? 'calm' : easing, progress(t, s * slot - fade / 2, s * slot + fade / 2));
        frames.push({ ...base, a: { source: s - 1, crop: cropAt(s - 1, t) }, b: { source: s, crop: cropAt(s, t) }, blend: 'crossfade', mix });
      } else {
        frames.push({ ...base, a: { source: s, crop: cropAt(s, t) }, blend: 'none', mix: 0 });
      }
    }
  }

  const plan: VideoPlan = { ok: true, output, fps, frameCount, durationSeconds: frameCount / fps, frames, sources: used.map((u) => ({ width: u.width, height: u.height })), notices: [...notices] };
  if (style === 'rawVsEdit') {
    const raw = input.rawSide ?? 'unknown';
    plan.labels = { a: raw === 'rawDecode' ? 'video.label.rawDecode' : raw === 'embeddedPreview' ? 'video.label.cameraPreview' : 'video.label.originalUnknown', b: 'video.label.edit' };
  } else if (twoPicture) plan.labels = { a: 'video.label.before', b: 'video.label.after' };
  return plan;
}
