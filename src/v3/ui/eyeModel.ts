/**
 * Zoom to eye's animal eyes pack (RTMPose AP-10K, through the licence-gated door src/providers/v3Models/rtmposeEyes.ts,
 * loaded only when Zoom to eye is pressed). The photo's review preview is read once per photo and the answer is kept,
 * so pressing again is instant. Leaves a `performance.measure` (v3-eye-model: the time, the file name and the point found)
 * so a proof can time it. The browser
 * specs' stand-in (engine/modelStubs.ts) answers on their pages.
 */
import type { FracBox } from '../../core/animalPose';
import type { ModelEyeAnswer } from '../engine/eyeZoomChain';
import { modelStubs } from '../engine/modelStubs';

type Door = typeof import('../../providers/v3Models/rtmposeEyes');
const loadDoor = (): Promise<Door> => import('../../providers/v3Models/rtmposeEyes');

/** One answer per photo and region (the last few photos), so a second press does not run the model again. */
const kept = new Map<string, Promise<ModelEyeAnswer>>();
const KEEP = 8;

async function bitmapOf(url: string): Promise<ImageBitmap> {
  const blob = await (await fetch(url)).blob();
  return createImageBitmap(blob);
}

/**
 * The animal eyes pack's answer for the subject in `region` of the picture at `url` (the photo's review preview,
 * upright): an eye, 'none' (looked, no confident eye), or 'noPack' (not usable here, or it failed: nothing is guessed).
 */
export function modelEye(photo: { id: string; name: string }, url: string | null, region: FracBox): Promise<ModelEyeAnswer> {
  const stubs = modelStubs();
  if (stubs) {
    const eye = stubs.photos[photo.name]?.eye;
    return Promise.resolve(eye === undefined || eye === 'not-usable' ? { kind: 'noPack' } : eye ? { kind: 'eye', ...eye } : { kind: 'none' });
  }
  if (!url) return Promise.resolve({ kind: 'noPack' });
  const key = `${photo.id}|${url}|${[region.x, region.y, region.w, region.h].map((v) => v.toFixed(4)).join(',')}`;
  let answer = kept.get(key);
  if (!answer) {
    answer = (async (): Promise<ModelEyeAnswer> => {
      try {
        const door = await loadDoor();
        if (!(await door.eyesUsable())) return { kind: 'noPack' };
        const bitmap = await bitmapOf(url);
        const start = performance.now();
        try {
          const eye = await door.eyeInRegion(bitmap, region);
          // For the timing proof: how long, and what it found (the file name and the point, never the picture).
          const detail = { photo: photo.name, found: !!eye && eye !== 'not-usable', ...(eye && eye !== 'not-usable' ? { x: eye.x, y: eye.y, score: eye.score } : {}) };
          try { performance.measure('v3-eye-model', { start, end: performance.now(), detail }); } catch { /* timing is optional */ }
          if (eye === 'not-usable') return { kind: 'noPack' };
          return eye ? { kind: 'eye', x: eye.x, y: eye.y, score: eye.score } : { kind: 'none' };
        } finally {
          bitmap.close();
        }
      } catch (problem) {
        console.warn('Zoom to eye could not use the animal eyes pack; using the focus area or the middle.', problem);
        return { kind: 'noPack' };
      }
    })();
    if (kept.size >= KEEP) kept.delete(kept.keys().next().value as string);
    kept.set(key, answer);
    void answer.then((a) => { if (a.kind === 'noPack') kept.delete(key); });
  }
  return answer;
}
