/**
 * Model stand-ins for the browser specs only (tests/v3-models.spec.ts): no weights exist in CI, so the specs say, per
 * file name, what each model stage would answer. Active only when the address has `?v3stubs=1` AND the page was given
 * `window.__inflightV3ModelStubs` before it loaded (Playwright's addInitScript); an ordinary visit has neither, and then
 * V3 uses its real runners through the licence gate. Nothing here runs or loads a model.
 */
import type { BoxCandidate, UnitBox } from '../../core/subjectFusion';
import type { Label, MaskAlpha, PipelinePicture, PipelineRunners, SpeciesAnswer } from './pipeline';

export interface PhotoStub {
  labels?: Label[];
  boxes?: BoxCandidate[];
  species?: SpeciesAnswer | 'unknown';
  /** Draw an outline (an oval filling the subject box) as the outline pack would. */
  outline?: boolean;
  /**
   * What the animal eyes pack answers for Zoom to eye: an eye (fractions of the picture, with its score), null for
   * "looked, no confident eye", or 'not-usable' (the pack is not on this device). Absent: not usable.
   */
  eye?: { x: number; y: number; score: number } | null | 'not-usable';
}

export interface ModelStubs {
  /** By original file name. A photo not named here answers as if no model were installed. */
  photos: Record<string, PhotoStub>;
  /** Answer "Tap an area" with a disc round each added tap, less removed ones (the outline pack's stand-in). */
  tap?: boolean;
  /** Milliseconds each stage takes, so the readiness badges can be seen changing. */
  delayMs?: number;
  /** Milliseconds the outline stage alone takes (as the real encoder's 10–13 s in a browser), so it lands after Edit opened. */
  outlineDelayMs?: number;
}

/** The stand-ins, only on a spec's page (see above); null otherwise. */
export function modelStubs(): ModelStubs | null {
  try {
    if (typeof location === 'undefined' || !/[?&]v3stubs=1(&|$)/.test(location.search)) return null;
    const stubs = (globalThis as unknown as { __inflightV3ModelStubs?: ModelStubs }).__inflightV3ModelStubs;
    return stubs && typeof stubs === 'object' && stubs.photos && typeof stubs.photos === 'object' ? stubs : null;
  } catch {
    return null;
  }
}

/** An oval filling `box` on a coarse grid (0..255), as the outline pack's kept grid. */
export function ovalGrid(box: UnitBox, edge = 96): MaskAlpha {
  const width = edge, height = edge;
  const data: number[] = new Array(width * height).fill(0);
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2, rx = box.w / 2, ry = box.h / 2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = ((x + 0.5) / width - cx) / rx, dy = ((y + 0.5) / height - cy) / ry;
      if (dx * dx + dy * dy <= 1) data[y * width + x] = 255;
    }
  }
  return { width, height, data, confidence: 'high' };
}

/** A disc area for the taps (fractions), at `w` × `h` mask pixels: added discs less removed ones. */
export function discArea(taps: readonly { x: number; y: number; add: boolean }[], w = 256, h = 256, radius = 0.12) {
  const data = new Uint8Array(w * h);
  let inside = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let on = false;
      for (const tap of taps) {
        if (Math.hypot((x + 0.5) / w - tap.x, (y + 0.5) / h - tap.y) <= radius) on = tap.add;
      }
      if (on) { data[y * w + x] = 1; inside += 1; }
    }
  }
  return inside ? { mask: { w, h, data }, share: inside / (w * h), refused: null as null } : null;
}

/** The pipeline's runners answering from the stand-ins, or null when this page has none. */
export function stubRunners(): PipelineRunners | null {
  const stubs = modelStubs();
  if (!stubs) return null;
  const of = (picture: PipelinePicture) => stubs.photos[picture.name ?? ''];
  const wait = () => new Promise((resolve) => setTimeout(resolve, Math.max(0, stubs.delayMs ?? 0)));
  const model = { id: 'stand-in', memoryMB: 1 };
  return {
    models: { labels: model, boxes: model, species: model, mask: model },
    labels: async (picture) => { await wait(); return of(picture)?.labels ?? null; },
    boxes: async (picture) => { await wait(); return of(picture)?.boxes ?? null; },
    species: async (picture) => { await wait(); return of(picture)?.species ?? null; },
    mask: async (picture, box) => {
      await wait();
      if (stubs.outlineDelayMs) await new Promise((resolve) => setTimeout(resolve, stubs.outlineDelayMs));
      return of(picture)?.outline ? ovalGrid(box ?? { x: 0.3, y: 0.3, w: 0.4, h: 0.4 }) : null;
    },
  };
}
