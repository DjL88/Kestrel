/**
 * Choose › Combine…: several selected photos made into one NEW photo, a panorama or a focus stack (owner, 1 Dec 2026:
 * "reuse V2's good features in V3"). The stitcher and the stacker are V2's (src/core/panorama.ts, focusStack.ts), run
 * off the interface thread (src/providers/combineOffThread.ts); this file is the V3 glue around them:
 * - which photos, in shoot order, and whether they can be combined at all (said before anything runs);
 * - one engine job ('merge') with progress and Stop in Jobs; each source is read at full size (an original's own file,
 *   or a RAW's full-size develop from its sensor data, never its embedded preview), so nothing is made smaller;
 * - a refusal says plainly why nothing was made (the frames do not overlap, do not line up, are too large…) and adds
 *   nothing;
 * - the new photo joins the project right after its sources, and its receipt in Jobs has one Undo that takes it out.
 * Originals are only read. Nothing in the new photo is generated.
 */
import type { V3Engine, V3Made, V3Photo } from '../contract';
import {
  combineCountProblem, combineFilename, combineLimits, type CombineHow, type CombineRefusal, type CombineWarningItem,
} from '../../core/combinePhotos';
import { maxCanvasPixels } from '../../core/exportLimits';
import { combineOffThread, type CombineFrame, type CombineRequest } from '../../providers/combineOffThread';
import { offerUndo } from './bulk';
import { T, known, say } from './text';

export type CombineEngine = Pick<V3Engine, 'snapshot' | 'startTask' | 'mergeSource' | 'addMade' | 'removeMade'>;

/** The selected photos in the order Choose shows the shoot (neighbours are matched to each other). */
export function combineSelection(photos: readonly V3Photo[], ids: readonly string[]): V3Photo[] {
  const chosen = new Set(ids);
  return photos.filter((photo) => chosen.has(photo.id));
}

/** Why these photos cannot be combined this way, before anything runs; null when they can be tried. */
export function selectionProblem(how: CombineHow, selected: readonly V3Photo[]): string | null {
  const count = combineCountProblem(how, selected.length);
  if (count === 'too-few') return say('combineTooFew', { min: combineLimits(how).min });
  if (count === 'too-many') return say('combineTooMany', { max: combineLimits(how).max });
  const unreadable = selected.find((photo) => photo.stage !== 'measured' || photo.kind === 'heic' || photo.kind === 'unsupported');
  return unreadable ? say('combineCannotRead', { name: unreadable.name }) : null;
}

/** Why nothing was made, in words; `n` is the 1-based photo it is about. */
export function refusalWords(how: CombineHow, refusal: CombineRefusal, selected: readonly V3Photo[]): string {
  const n = refusal.frameNumber ?? 1;
  switch (refusal.reason) {
    case 'too-few': return say('combineTooFew', { min: combineLimits(how).min });
    case 'too-many': return say('combineTooMany', { max: combineLimits(how).max });
    case 'size-mismatch': return T.combineSizeMismatch;
    case 'too-flat': return say('combineTooFlat', { n });
    case 'unrelated': return say(how === 'panorama' ? 'combinePanoUnrelated' : 'combineStackUnrelated', { n });
    case 'ambiguous': return say('combineAmbiguous', { n });
    case 'vertical': return T.combineVertical;
    case 'too-large': return T.combineTooLarge;
    case 'no-coverage': return T.combineNoCoverage;
    case 'unreadable': return say('combineCannotRead', { name: selected[n - 1]?.name ?? '' });
  }
}

export function warningWords(warning: CombineWarningItem): string {
  switch (warning.code) {
    case 'exposure-differs': return T.combineExposureDiffers;
    case 'seams-visible': return T.combineSeamsVisible;
    case 'equally-sharp': return T.combineEquallySharp;
    case 'frame-unused': return say('combineFrameUnused', { n: warning.frameNumber ?? 1 });
    case 'one-frame-dominates': return T.combineOneDominates;
  }
}

/** A source the engine would not give at full size: the RAW reason when there is one, never a smaller picture. */
export function sourceWords(key: string, name: string): string {
  if (key === 'msgExportNeedsRawDecoder') return say('combineRawNeedsDecoder', { name });
  if (key === 'msgExportRawFailed' || key === 'msgDevelopTimedOut') return `${known(key) ?? ''} ${say('combineCannotRead', { name })}`.trim();
  return say('combineCannotRead', { name });
}

const keyOf = (error: unknown) => (error instanceof Error ? error.message : '');
const isStop = (error: unknown, signal: AbortSignal) => signal.aborted || (error instanceof DOMException && error.name === 'AbortError');

export interface CombineDeps {
  /** The runner (tests stand in a fake). */
  run?: typeof combineOffThread;
  now?: () => number;
  /** The largest picture this device can draw (default from the browser). */
  devicePixels?: number;
  /** Told once the job ends: what was added, or why not (a calm message that times out). */
  onEnd?: (tone: 'done' | 'info', text: string) => void;
}

function deviceLimit(): number {
  if (typeof navigator === 'undefined') return 120_000_000;
  return maxCanvasPixels({ userAgent: navigator.userAgent, platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints });
}

/**
 * Start combining these photos (already checked with `selectionProblem`). Returns the job's id and the new photo's
 * name; the work runs in Jobs, where it can be stopped.
 */
export function startCombine(engine: CombineEngine, how: CombineHow, selected: readonly V3Photo[], deps: CombineDeps = {}): { jobId: string; name: string } {
  const { run = combineOffThread, now = Date.now, devicePixels = deviceLimit(), onEnd = () => undefined } = deps;
  const photos = [...selected];
  const taken = new Set(engine.snapshot().photos.map((photo) => photo.name.toLowerCase()));
  const name = combineFilename(photos[0]?.name ?? 'photo', how, photos.length, taken);
  const n = photos.length;
  let jobId = '';

  const refuse = (photo: V3Photo | undefined, words: string) => {
    onEnd('info', `${words} ${T.combineNotAdded}`);
    const about = photo ?? photos[0];
    return { failed: [{ id: about?.id ?? '', name: about?.name ?? name, message: words }], notes: [] as string[] };
  };

  jobId = engine.startTask({
    kind: 'merge', name: say(how === 'panorama' ? 'combineJobPanorama' : 'combineJobStack', { name }), total: n + 2,
    run: async (report, signal) => {
      const total = n + 2;
      try {
        // Each source at full size, one after another (a RAW's develop waits its turn with the other full-size work).
        const frames: CombineFrame[] = [];
        for (let i = 0; i < n; i += 1) {
          report(i, total);
          try {
            frames.push(await engine.mergeSource(photos[i].id, signal));
          } catch (error) {
            if (isStop(error, signal)) throw error;
            return refuse(photos[i], sourceWords(keyOf(error), photos[i].name));
          }
        }
        report(n, total);
        const request: CombineRequest = {
          how, frames, devicePixels, createdAt: now(),
          sources: photos.map((photo) => ({ id: photo.id, name: photo.name, key: `${photo.name}:${photo.size}` })),
        };
        const { outcome, onMainThread } = await run(request, { signal, onProgress: (share) => report(n + Math.min(0.99, Math.max(0, share)), total) });
        if (!outcome.ok) return refuse(photos[(outcome.refusal.frameNumber ?? 1) - 1], refusalWords(how, outcome.refusal, photos));
        report(n + 1, total);
        const file = new File([outcome.png], name, { type: 'image/png', lastModified: now() });
        const made: V3Made = { how, fromIds: photos.map((p) => p.id), from: photos.map((p) => p.name), picture: outcome.recipe.sourcePicture, recipe: outcome.recipe };
        const id = engine.addMade(file, made);
        if (!id) return refuse(photos[0], T.combineNotAdded);
        // One Undo on the receipt takes the new photo out again (a moment later if it is still being read).
        offerUndo(jobId, () => {
          if (!engine.snapshot().photos.some((photo) => photo.id === id)) return 0;
          return engine.removeMade(id) ? 1 : null;
        }, T.combineUndone);
        const done = say(how === 'panorama' ? 'combineDonePanorama' : 'combineDoneStack', { name, count: n });
        const notes = [
          done,
          say('combineFrom', { names: photos.map((p) => p.name).join(', ') }),
          ...(outcome.keptPercent !== undefined ? [say('combineCropNote', { percent: outcome.keptPercent })] : []),
          ...(outcome.recipe.sourcePicture === 'raw-develop' ? [T.combineFromRaw] : []),
          ...outcome.warnings.map(warningWords),
          ...(onMainThread ? [T.combineMainThread] : []),
          T.combineKeepNote,
        ];
        report(total, total);
        onEnd('done', done);
        return { failed: [], notes };
      } catch (error) {
        if (isStop(error, signal)) { onEnd('info', T.combineStopped); return { failed: [] }; }
        return refuse(photos[0], T.combineNotAdded);
      }
    },
  });
  return { jobId, name };
}
