// Zoom targets, found ahead of time: the subject (the same off-thread detector masks use) and, inside it, the eye (the
// model-free finder V1 uses). Run in the background as soon as a photo is shown, and for the photos either side of it,
// from the preview the canvas already shows, so 100% and Zoom to eye are instant. Results are kept per photo and preview,
// so nothing is searched twice. Only a view ever moves on these: nothing is judged sharp or in focus. With the 'Zoom to
// the detected subject' preview (subjectBoxZoom) on, a device without the subject outline uses the detector's box
// (searchZoomTargets), unless the owner has switched the subject finder off.

import type { EyeCandidate } from '../core/eyeFinder';
import { ownerSwitchOff } from '../core/featureSwitches';
import type { SubjectGrid } from '../core/maskTypes';
import { previewOn } from '../core/previewFeatures';
import { GUIDED_RENDER_EDGE, type PixelBox } from '../core/subjectGuide';
import { SUBJECT_MASK_STAND_IN } from '../core/subjectStandIn';
import { eyeInCrop } from '../core/eyeCrop';
import { detectorBoxToPicture, eyeOnPicture, padBox, subjectBox, type PictureBox, type SubjectSource } from '../v2/engineClient/eyeZoom';
import { subjectStep } from './subjectSteps';

export interface ZoomTargets {
  /** The eye, 0 to 1 across the whole picture, or null when none stood out. */
  eye: EyeCandidate | null;
  /** The subject's box, 0 to 1 across the whole picture, or null when the detector found no usable subject. */
  subject: PictureBox | null;
  /** Where the subject's box came from. A detector box alone is never given to the colour advice (eyeZoom.ts). */
  source: SubjectSource;
}

/** What one search needs, so the order of looking can be tested without a browser. */
export interface ZoomSearch {
  /** The subject outline on the framed picture. Rejects when it cannot run on this device. */
  outline: () => Promise<{ usable: boolean; grid: SubjectGrid }>;
  /** The detector's best box, in pixels of the framed picture, or null when it saw nothing. */
  detectorBox: () => Promise<{ box: PixelBox; score: number } | null>;
  /**
   * Forget a detector failure remembered from earlier (objectDetector's resetDetectorFailure), so the detector gets one
   * fresh try in this search. A model fetch that failed once (as it can under load) otherwise stays failed for the rest
   * of the session, and every Zoom to eye found from then on would go to the centre.
   */
  retryDetector?: () => Promise<void> | void;
  /** The framed picture's size, which the detector's pixels are counted in. */
  framed: { width: number; height: number };
  /** The 'Zoom to the detected subject' preview (subjectBoxZoom): when the outline cannot run, use the detector's box instead. */
  boxWithoutOutline: boolean;
  /**
   * A crop of the whole picture (0 to 1 across it), at the preview's own resolution: its luminance, or (in the app) its
   * RGBA pixels, whose brightness and eye search then run in the subject steps worker (subjectSteps.ts).
   */
  readCrop: (region: PictureBox) => { luma: Float32Array; width: number; height: number } | { rgba: Uint8ClampedArray; width: number; height: number };
}

/**
 * The subject, from its outline (or, with the preview on and no outline, from the detector's box), then the eye in a
 * padded crop of it. With the preview off, an outline that cannot run is still a failure, exactly as before.
 */
export async function searchZoomTargets(search: ZoomSearch): Promise<ZoomTargets> {
  let subject: PictureBox | null;
  let grid: SubjectGrid | null = null;
  let source: SubjectSource;
  try {
    const found = await search.outline();
    grid = found.grid;
    subject = found.usable ? subjectBox(found.grid) : null;
    source = 'outline';
  } catch (problem) {
    // The owner's switch for the subject finder also covers this path (its preview is listed under it, so previewOn is
    // already off): checked again here, so the detector is never asked while it is switched off.
    if (!search.boxWithoutOutline || ownerSwitchOff('subject-detector')) throw problem;
    let found: { box: PixelBox; score: number } | null;
    // No detector either: the outline's own failure is the honest answer (the zoom then goes to the centre).
    try {
      found = await search.detectorBox();
    } catch {
      // One fresh try, as a cull scan gets (browserAutoCull.ts). A detector that really cannot run fails again here.
      if (!search.retryDetector) throw problem;
      try {
        await search.retryDetector();
        found = await search.detectorBox();
      } catch { throw problem; }
    }
    subject = found ? detectorBoxToPicture(found.box, found.score, search.framed.width, search.framed.height) : null;
    source = 'detectorBox';
  }
  if (!subject) return { eye: null, subject: null, source };
  // A small or distant subject is only a few hundred pixels of a whole-frame search, so its eye was a speck the finder
  // could not tell from plumage. Searching a padded crop of the subject, from the full preview, gives it real pixels.
  const region = padBox(subject, 0.12);
  const crop = search.readCrop(region);
  const found = 'rgba' in crop
    ? await subjectStep({ type: 'eye', rgba: crop.rgba, width: crop.width, height: crop.height, grid, region })
    : eyeInCrop(crop.luma, crop.width, crop.height, grid, region);
  return { subject, eye: eyeOnPicture(found.eye, region, found.weighted), source };
}

type Picture = HTMLImageElement | HTMLCanvasElement;
const sizeOf = (picture: Picture) => picture instanceof HTMLImageElement
  ? { w: picture.naturalWidth, h: picture.naturalHeight } : { w: picture.width, h: picture.height };

/**
 * TEST SEAM, browser tests only: builds with the subject stand-in (VITE_SUBJECT_MASK_STAND_IN, refused by release
 * builds) can withhold the outline, as on a device without it, so the detector-box path can be seen working.
 */
export const WITHHOLD_OUTLINE_FOR_TESTS_KEY = 'kestrel.test.withhold-subject-outline';
const outlineWithheldForTests = (): boolean => {
  if (!SUBJECT_MASK_STAND_IN) return false;
  try { return localStorage.getItem(WITHHOLD_OUTLINE_FOR_TESTS_KEY) === '1'; } catch { return false; }
};

/** Find the subject, then look for the eye in a close crop of it at the preview's own resolution. */
export async function findZoomTargets(picture: Picture, boxWithoutOutline = previewOn('subjectBoxZoom')): Promise<ZoomTargets> {
  const { w, h } = sizeOf(picture);
  if (!(w > 15 && h > 15)) return { eye: null, subject: null, source: 'outline' };
  const scale = Math.min(1, GUIDED_RENDER_EDGE / Math.max(w, h));
  const framed = document.createElement('canvas');
  framed.width = Math.max(16, Math.round(w * scale));
  framed.height = Math.max(16, Math.round(h * scale));
  const context = framed.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas unavailable');
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture, 0, 0, framed.width, framed.height);
  return searchZoomTargets({
    outline: async () => {
      if (outlineWithheldForTests()) throw new Error('The subject outline is withheld for this test.');
      const { detectSubjectGuided } = await import('./subjectDetector');
      const found = await detectSubjectGuided(framed);
      return { usable: found.assessment.usable, grid: found.grid };
    },
    detectorBox: async () => {
      const { findSubject } = await import('./objectDetector');
      const found = await findSubject(framed);
      return found ? { box: found.detection.box, score: found.detection.score } : null;
    },
    retryDetector: async () => { (await import('./objectDetector')).resetDetectorFailure(); },
    framed: { width: framed.width, height: framed.height },
    boxWithoutOutline,
    readCrop: (region) => {
      const sourceW = region.width * w;
      const sourceH = region.height * h;
      const cropScale = Math.min(1, 1600 / Math.max(sourceW, sourceH));
      const crop = document.createElement('canvas');
      crop.width = Math.max(16, Math.round(sourceW * cropScale));
      crop.height = Math.max(16, Math.round(sourceH * cropScale));
      const cropContext = crop.getContext('2d', { willReadFrequently: true });
      if (!cropContext) throw new Error('Canvas unavailable');
      cropContext.imageSmoothingQuality = 'high';
      cropContext.drawImage(picture, region.x * w, region.y * h, sourceW, sourceH, 0, 0, crop.width, crop.height);
      // The pixels only: their brightness and the eye search run in the subject steps worker (searchZoomTargets).
      return { rgba: cropContext.getImageData(0, 0, crop.width, crop.height).data, width: crop.width, height: crop.height };
    },
  });
}

const KEEP = 48;
const found = new Map<string, Promise<ZoomTargets | null>>();
/** One search at a time, so a quick flick through photos never competes with what is on screen. */
let queue: Promise<unknown> = Promise.resolve();

function loadPicture(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The preview could not be read.'));
    image.src = url;
  });
}

/** What was found, or will be, for this photo's preview. Null when the search could not run on this device. */
export function zoomTargetsFor(photoId: string, previewUrl: string): Promise<ZoomTargets | null> {
  // The preview switch is part of the key, so turning it on or off never reuses an answer found the other way.
  const boxWithoutOutline = previewOn('subjectBoxZoom');
  const key = `${photoId}\u0000${previewUrl}\u0000${boxWithoutOutline ? 'box' : 'outline'}`;
  const known = found.get(key);
  if (known) {
    found.delete(key);
    found.set(key, known);
    return known;
  }
  const search = queue.then(async () => {
    if (!previewUrl) return null;
    const picture = await loadPicture(previewUrl);
    return findZoomTargets(picture, boxWithoutOutline);
  }).catch(() => null);
  queue = search;
  found.set(key, search);
  while (found.size > KEEP) found.delete(found.keys().next().value as string);
  // A failed search is not remembered, so it is tried again next time.
  void search.then((result) => { if (result === null && found.get(key) === search) found.delete(key); });
  return search;
}

