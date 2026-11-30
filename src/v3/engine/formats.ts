/**
 * The ready-to-post formats of V3's Export step (owner, 29 Nov 2026: import RAWs, get the best out ready to post, in
 * the formats the person wants, each cropped to the best position). Pure: no DOM, no worker.
 *
 * This only DECIDES each file: which part of the edited picture it shows and at what size. The export worker cuts and
 * encodes; the original is never touched. Sizes and file-name shapes come from V2's format list (`exportFormats.ts`),
 * and the framing round the subject from `formatFraming.ts` (which uses the crop suggestion's own rules).
 *
 * What a crop may hold, in order: the V3 classical subject (medium or high confidence only), else the camera's AF box
 * (a hint: the frame only slides to keep it, never zooms in on it), else nothing, and the format keeps its middle.
 * A subject is never cut: when it is larger than a shape can show, that file keeps the whole picture at the format's
 * size and says so, rather than trimming the subject to fit.
 */
import { fileSuffix, formatById, shapeLabel } from '../../core/exportFormats';
import { frameFormat, largestFrame, subjectFits, usableBox } from '../../core/formatFraming';
import type { SubjectFractions } from '../../core/proposeCrop';
import type { V3Box, V3FormatId, V3FrameFit, V3Photo } from '../contract';

/** One format the person can tick. `aspect` null = the picture's own shape; `follow` = turns with an upright picture. */
export interface V3FormatSpec {
  id: V3FormatId;
  /** Width and height of the file asked for (never enlarged); 0 × 0 = full size. */
  width: number;
  height: number;
  /** For the whole-picture formats: the long edge, or null for full size. */
  longEdge: number | null;
  /** Turns with the picture: a 3:2 format on an upright picture is 2:3. */
  follow: boolean;
  /** Made much smaller than the picture, for a screen: sharpened for its size. */
  screen: boolean;
}

const sized = (id: string): { width: number; height: number } => {
  const format = formatById(id);
  if (!format) throw new Error(`Unknown export format ${id}`);
  return { width: format.width, height: format.height };
};

/** In the order the Export screen lists them. Instagram and story sizes are V2's (`exportFormats.ts`). */
export const V3_FORMATS: readonly V3FormatSpec[] = [
  { id: 'full', width: 0, height: 0, longEdge: null, follow: false, screen: false },
  { id: 'long2048', width: 0, height: 0, longEdge: 2048, follow: false, screen: true },
  { id: 'ig45', ...sized('ig-45'), longEdge: null, follow: false, screen: true },
  { id: 'ig11', ...sized('ig-11'), longEdge: null, follow: false, screen: true },
  { id: 'story', ...sized('ig-story'), longEdge: null, follow: false, screen: true },
  { id: 'r32', width: 2048, height: 1365, longEdge: null, follow: true, screen: true },
  { id: 'r169', width: 1920, height: 1080, longEdge: null, follow: false, screen: true },
];

export const V3_FORMAT_IDS: readonly V3FormatId[] = V3_FORMATS.map((format) => format.id);

export function formatSpec(id: V3FormatId): V3FormatSpec | undefined {
  return V3_FORMATS.find((format) => format.id === id);
}

/** Known format ids, once each, in the screen's order. Anything else is dropped. */
export function cleanFormats(ids: readonly string[] | undefined): V3FormatId[] {
  const wanted = new Set(ids ?? []);
  return V3_FORMAT_IDS.filter((id) => wanted.has(id));
}

/** What a crop should hold. */
export interface V3Hold {
  /** The classical subject's box, when found with medium or high confidence. */
  subject: V3Box | null;
  /** The camera's AF box, a hint only. */
  focus: V3Box | null;
}

export const toFractions = (box: V3Box): SubjectFractions => ({ x0: box.x, y0: box.y, x1: box.x + box.w, y1: box.y + box.h });

/** The subject only when it is not a low-confidence guess; the AF box as it is. Unusable boxes become null. */
export function holdFor(subject: { box: V3Box; confidence: 'high' | 'medium' | 'low' } | null | undefined, focus: V3Box | null | undefined): V3Hold {
  const ok = (box: V3Box | null | undefined): V3Box | null => (box && usableBox(toFractions(box)) ? { ...box } : null);
  return { subject: subject && subject.confidence !== 'low' ? ok(subject.box) : null, focus: ok(focus) };
}

type Sure = 'high' | 'medium' | 'low';

/**
 * The subject Share frames round, refined when it can be: the edit's subject when the subject outline drew it, else the
 * pipeline's outline extent, else the edit's own subject, else the subject finder's box. A low-confidence guess (and
 * the AF point alone) is never used here: holdFor then keeps the focus point or the middle, and says so.
 */
export function refinedSubject(photo: Pick<V3Photo, 'edit' | 'found'>): { box: V3Box; confidence: Sure } | null {
  const auto = photo.edit.auto?.subject ?? null;
  const found = photo.found?.subject ?? null;
  const sure = <T extends { confidence: Sure } | null>(s: T) => (s && s.confidence !== 'low' ? s : null);
  if (sure(auto) && auto!.method === 'subject-outline') return { box: auto!.box, confidence: auto!.confidence };
  if (sure(found) && found!.source === 'outline') return { box: found!.box, confidence: found!.confidence };
  if (sure(auto)) return { box: auto!.box, confidence: auto!.confidence };
  if (sure(found) && found!.source === 'detector') return { box: found!.box, confidence: found!.confidence };
  return null;
}

/** One file to make: the whole-pixel part of the picture, the size to make it, and how it was framed. */
export interface V3OutputPlan {
  format: V3FormatId;
  /** Whole pixels of the edited picture. */
  rect: { x: number; y: number; width: number; height: number };
  width: number;
  height: number;
  fit: V3FrameFit;
  sharpen: boolean;
}

const finite = (value: number) => Number.isFinite(value);

/** Fractions to whole pixels of exactly `w` × `h`, starting as near `x0`,`y0` as the picture allows, and still holding `must`. */
function pixelsOf(x0: number, y0: number, w: number, h: number, W: number, H: number, must: SubjectFractions | null) {
  const place = (start: number, size: number, total: number, low: number | null, high: number | null) => {
    let at = Math.round(start * total);
    // Rounding must not cut the box it holds by a pixel.
    if (low !== null && high !== null && size >= Math.ceil(high * total) - Math.floor(low * total)) {
      at = Math.min(at, Math.floor(low * total));
      at = Math.max(at, Math.ceil(high * total) - size);
    }
    return Math.min(total - size, Math.max(0, at));
  };
  return {
    x: place(x0, w, W, must?.x0 ?? null, must?.x1 ?? null),
    y: place(y0, h, H, must?.y0 ?? null, must?.y1 ?? null),
    width: w,
    height: h,
  };
}

/** Every pixel the box touches lies inside `rect`. */
export function holdsPixels(rect: { x: number; y: number; width: number; height: number }, box: SubjectFractions, W: number, H: number): boolean {
  return rect.x <= Math.floor(box.x0 * W) && rect.y <= Math.floor(box.y0 * H)
    && rect.x + rect.width >= Math.min(W, Math.ceil(box.x1 * W)) && rect.y + rect.height >= Math.min(H, Math.ceil(box.y1 * H));
}

/** The whole-pixel size of a frame of `aspect` that is `share` of the largest one, inside W × H. */
function frameSize(W: number, H: number, aspect: number, widthShare: number) {
  const largest = largestFrame(W / H, aspect);
  // Rounded up, so rounding never makes a frame a pixel too small for what it holds.
  let width = Math.max(1, Math.min(W, Math.ceil(Math.min(largest.w, widthShare) * W - 1e-6)));
  let height = Math.round(width / aspect);
  if (height > H) { height = H; width = Math.max(1, Math.min(W, Math.round(H * aspect))); }
  return { width, height: Math.max(1, height) };
}

/** Never enlarged: the scale that fits `rect` inside `width` × `height`, at most 1. */
function fitInside(rect: { width: number; height: number }, width: number, height: number) {
  if (!(width > 0 && height > 0)) return { width: rect.width, height: rect.height };
  const scale = Math.min(1, width / rect.width, height / rect.height);
  return { width: Math.max(1, Math.round(rect.width * scale)), height: Math.max(1, Math.round(rect.height * scale)) };
}

/** Plan one format on a W × H edited picture. Null when the picture has no usable size. */
export function planFormat(spec: V3FormatSpec, W: number, H: number, hold: V3Hold): V3OutputPlan | null {
  if (!finite(W) || !finite(H) || W < 1 || H < 1) return null;
  const whole = { x: 0, y: 0, width: Math.round(W), height: Math.round(H) };
  if (!(spec.width > 0 && spec.height > 0)) {
    const longEdge = spec.longEdge ?? 0;
    const size = longEdge > 0 ? fitInside(whole, longEdge, longEdge) : { width: whole.width, height: whole.height };
    return { format: spec.id, rect: whole, ...size, fit: 'whole', sharpen: spec.screen && size.width < whole.width };
  }
  const turned = spec.follow && H > W;
  const outW = turned ? spec.height : spec.width, outH = turned ? spec.width : spec.height;
  const aspect = outW / outH;
  const done = (rect: V3OutputPlan['rect'], fit: V3FrameFit): V3OutputPlan => {
    const size = fitInside(rect, outW, outH);
    return { format: spec.id, rect, ...size, fit, sharpen: spec.screen && size.width < rect.width };
  };

  const subject = hold.subject ? toFractions(hold.subject) : null;
  if (subject && usableBox(subject)) {
    // Too big for this shape even at its largest: never cut. The whole picture goes out at the format's size.
    if (!subjectFits(subject, W / H, aspect, 0)) return done(whole, 'kept-whole');
    const frame = frameFormat({ width: W, height: H, aspect, subject });
    if (frame?.rect) {
      const size = frameSize(W, H, aspect, frame.rect.x1 - frame.rect.x0);
      const rect = pixelsOf(frame.rect.x0, frame.rect.y0, size.width, size.height, W, H, subject);
      // Checked again in whole pixels: a subject that fits only to within a pixel is kept whole, never cut by rounding.
      if (!holdsPixels(rect, subject, W, H)) return done(whole, 'kept-whole');
      return done(rect, frame.fit === 'held' ? 'subject' : 'tight');
    }
  }

  // No subject: the largest frame of this shape, slid only as far as it must go to hold the camera's focus point.
  const size = frameSize(W, H, aspect, 1);
  const focus = hold.focus ? toFractions(hold.focus) : null;
  const fw = size.width / W, fh = size.height / H;
  if (focus && usableBox(focus) && focus.x1 - focus.x0 <= fw && focus.y1 - focus.y0 <= fh) {
    const centre = (low: number, high: number, share: number) => Math.min(1 - share, Math.max(0, (low + high) / 2 - share / 2));
    const rect = pixelsOf(centre(focus.x0, focus.x1, fw), centre(focus.y0, focus.y1, fh), size.width, size.height, W, H, focus);
    return done(rect, 'focus');
  }
  return done(pixelsOf(0.5 - fw / 2, 0.5 - fh / 2, size.width, size.height, W, H, null), 'centred');
}

/** Every chosen format for one picture, in the screen's order. */
export function planFormats(ids: readonly V3FormatId[], W: number, H: number, hold: V3Hold): V3OutputPlan[] {
  return cleanFormats(ids).flatMap((id) => {
    const spec = formatSpec(id);
    const plan = spec ? planFormat(spec, W, H, hold) : null;
    return plan ? [plan] : [];
  });
}

/** The part of a file name that tells one format of a photo from another ('' for full size). Uses V2's names. */
export function formatSuffix(id: V3FormatId, width = 0, height = 0): string {
  const spec = formatSpec(id);
  if (!spec || id === 'full') return '';
  if (id === 'long2048') return `${spec.longEdge}px`;
  // A format turned for an upright picture is named by the shape it came out as (2x3, not 3x2).
  if (spec.follow && width > 0 && height > 0) return shapeLabel(width, height).replace(':', 'x');
  const v2 = formatById(id === 'ig45' ? 'ig-45' : id === 'ig11' ? 'ig-11' : id === 'story' ? 'ig-story' : '');
  return (v2 ? fileSuffix(v2) : undefined) ?? shapeLabel(spec.width, spec.height).replace(':', 'x');
}

/**
 * A file name for one format of a photo: `DSC_1234-inflight.jpg` for full size (as before), `DSC_1234-inflight-4x5.jpg`
 * for a 4:5 post. Never the same name twice in one export (`used` holds lower-case names already given).
 */
export function formatFileName(name: string, id: V3FormatId, format: 'jpeg' | 'tiff16', used: Set<string>, width = 0, height = 0): string {
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_') || 'photo';
  const ext = format === 'jpeg' ? 'jpg' : 'tif';
  const suffix = formatSuffix(id, width, height);
  const stem = suffix ? `${base}-inflight-${suffix}` : `${base}-inflight`;
  let candidate = `${stem}.${ext}`;
  for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${stem}-${n}.${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}
