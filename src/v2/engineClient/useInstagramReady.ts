import { useCallback, useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { learnedLeanings } from '../../core/editStyle';
import { subjectKindOf, subjectsToHold, type InstagramPlan, type SeenSubject } from '../../core/instagramReady';
import { DEFAULT_FRAMING, drawFramedPhoto } from '../../core/photoFraming';
import type { SubjectFractions } from '../../core/proposeCrop';
import { isRawPreviewFile } from '../../core/rawFormats';
import type { CullingState, PhotoFrame } from '../../core/types';
import { guardResult } from '../../core/visionGuardian';
import { engineText } from '../../i18n/areas/engine';
import { instagramReadyText } from '../../i18n/areas/instagramReady';
import { loadAnalysisPicture } from '../../providers/analysisPicture';
import type { BrowserPreviewProvider } from '../../providers/browserPreviewProvider';
import { isDesktopApp, isMobileShell } from '../../providers/desktopShell';
import { loadImage } from '../../providers/loadImage';
import { hasLocalVision } from '../../providers/localVision';
import { askOnDeviceGuardian } from '../../providers/visionGuardian';
import type { ExportRequest } from '../ui/contract';
import { createDefaultSizes } from '../ui/stub';
import { guardianOrder } from './assistGuardian';
import { isAutoUnavailable } from './autoUnavailable';
import { loadEditStyle } from './editStyleStore';
import { frameForInstagram, instagramRequest } from './instagramReady';
import { frameTickedFormats, type FramedFormat } from './tickedFormats';
import { setInstagramReadyBusy as setBusy } from './instagramReadyStore';
import { runAuto, type AutoRun } from './runAuto';
import { commitFinishEdit, finishOne, type FinishDeps } from './runFinishBatch';

/**
 * "Ready to post" (a preview, off by default). Owner, 28 Nov 2026: import a RAW and get a photo out that is ready to
 * post, without pressing lots of buttons; 29 Nov: Instagram was one example, the formats are whichever the person has
 * ticked. The module keeps its first name. One press does, for each chosen photo:
 *
 *  1. The look: the same checked Auto a press of Auto gives (finishOne: Auto's own gates, then the vision check where
 *     that model is installed), as one Undo step. A photo that already has an edit keeps it, whether the person made
 *     it or Auto-pilot did at import.
 *  2. The frames: every format ticked on the photo in Formats, each framed round the subject (tickedFormats.ts). With
 *     no format ticked, one Instagram shape is picked for the picture instead (instagramReady.ts). A framing a format
 *     already has on this photo is kept.
 *  3. The files: the ordinary export of those formats, as JPEGs, sharpened for their size (outputSharpen.ts). All the
 *     chosen photos go out as one export, so the desktop app asks where to save once.
 *
 * When the files are saved it says so, with what was done to the photo, as the last word on the screen.
 *
 * Everything goes through paths that already exist (History, Formats, Export), so each part can be undone or changed
 * afterwards, nothing is uploaded and the original is never written. Nothing here judges or rejects a photo.
 */

export interface InstagramReadyControl {
  /** Make these photos ready. Resolves when the export has been handed over (or nothing could be done, said in words). */
  run: (photoIds: readonly string[]) => Promise<void>;
}

interface Inputs {
  stateRef: MutableRefObject<CullingState | null>;
  mutate: (change: (current: CullingState) => CullingState) => void;
  provider: MutableRefObject<BrowserPreviewProvider | null>;
  editStyleOn: boolean;
  say: (text: string) => void;
  /**
   * The workspace's own export: the same plan, queue, file names and save path as the Export dialog. `after` is called
   * once the queued export has ended, with how many files it held, after the workspace has said its own notice; it is
   * not called when nothing was queued.
   */
  runExport: (request: ExportRequest, after?: (result: 'done' | 'failed' | 'cancelled', files: number) => void) => void | Promise<void>;
}

/** Long edge of the picture the subject is looked for in. */
const LOOK_EDGE = 1280;
interface Seen { width: number; height: number; subject: SubjectFractions | null }

/**
 * The framed picture's shape and, when one can be found, its subject. `known` is a subject Auto already found (its
 * mask), which is better than a box. Otherwise the bundled detector looks, and the frame must hold every person,
 * vehicle or animal that belongs with the main one (subjectsToHold: two birds stay together). When it cannot run or
 * is not sure of the main subject, there is no subject, and the plan then keeps the whole picture. A RAW is looked
 * at from its sensor develop, never from the camera's embedded preview.
 */
async function lookAt(frame: PhotoFrame, provider: BrowserPreviewProvider, signal: AbortSignal, known?: SubjectFractions | null): Promise<Seen | null> {
  const raw = !frame.isDemo && isRawPreviewFile(frame.filename);
  const developed = raw ? await loadAnalysisPicture(frame, provider, signal).catch(() => null) : null;
  signal.throwIfAborted();
  if (raw && !developed) return null;
  const url = developed ? null : await provider.getFullPreviewUrl(frame, 'selected').catch(() => null);
  const source = developed ?? (url ? await loadImage(url).catch(() => null) : null);
  signal.throwIfAborted();
  if (!source || !(source.naturalWidth > 0) || !(source.naturalHeight > 0)) return null;
  const canvas = document.createElement('canvas');
  try {
    drawFramedPhoto(source, canvas, frame.framing ?? DEFAULT_FRAMING, { scale: Math.min(1, LOOK_EDGE / Math.max(source.naturalWidth, source.naturalHeight)) });
    const { width, height } = canvas;
    if (width < 16 || height < 16) return null;
    if (known) return { width, height, subject: known };
    let subject: SubjectFractions | null = null;
    try {
      const { findSubjectsSamePass } = await import('../../providers/objectDetector');
      const clamp = (value: number) => Math.min(1, Math.max(0, value));
      const seen: SeenSubject[] = [];
      // In the detector's own order (most important first), keeping only what a photo can be about.
      for (const { detection } of await findSubjectsSamePass(canvas, signal)) {
        const kind = subjectKindOf(detection.classId);
        if (!kind) continue;
        const { x, y, w, h } = detection.box;
        seen.push({ kind, score: detection.score, box: { x0: clamp(x / width), y0: clamp(y / height), x1: clamp((x + w) / width), y1: clamp((y + h) / height) } });
      }
      subject = subjectsToHold(seen);
    } catch {
      signal.throwIfAborted();
      subject = null; // no detector on this device: nothing is guessed
    }
    return { width, height, subject };
  } finally {
    canvas.width = 0; canvas.height = 0;
  }
}

function frameLine(plan: InstagramPlan, keptOwnCrop: boolean): string {
  const words = instagramReadyText;
  const line = keptOwnCrop ? words.keptFrame
    : plan.reason === 'subject-portrait' ? words.portrait
    : plan.reason === 'subject-square' ? words.square
    : plan.reason === 'subject-whole' ? words.whole
    : plan.reason === 'too-tall' ? words.tooTall
    : words.noSubject;
  return plan.widerThanInstagram ? `${line} ${words.wide}` : plan.tallerThanInstagram ? `${line} ${words.tall}` : line;
}

/** What happened to a photo's ticked formats, in words: how many were framed, which need a look, how many were left. */
function formatsLine(formats: readonly FramedFormat[]): string {
  const words = instagramReadyText;
  const framed = formats.filter((item) => item.outcome === 'held' || item.outcome === 'tight').length;
  const cut = formats.filter((item) => item.outcome === 'cut').map((item) => item.label);
  const kept = formats.filter((item) => item.outcome === 'kept' || item.outcome === 'split').length;
  return [
    framed ? words.formatsFramed(framed) : '',
    cut.length ? words.formatsCut(cut.join(', ')) : '',
    kept ? words.formatsKept(kept) : '',
    // Only when nothing at all was framed for want of a subject: said once, not per format.
    !framed && !cut.length && formats.some((item) => item.outcome === 'none') ? words.formatsMiddle : '',
  ].filter(Boolean).join(' ');
}

export function useInstagramReady({ stateRef, mutate, provider, editStyleOn, say, runExport }: Inputs): InstagramReadyControl {
  const working = useRef<AbortController | null>(null);
  // Leaving the workspace stops a run between photos; what was already applied stays, each as its own Undo step.
  useEffect(() => () => { if (working.current) { working.current.abort(); working.current = null; setBusy(false); } }, []);

  const run = useCallback(async (photoIds: readonly string[]): Promise<void> => {
    const words = instagramReadyText;
    if (working.current) { say(words.running); return; }
    const state = stateRef.current;
    const source = provider.current;
    const ids = [...new Set(photoIds)];
    if (!state || !source || !ids.length) { say(words.choose); return; }
    const controller = new AbortController();
    working.current = controller;
    setBusy(true);
    const { signal } = controller;
    const projectKey = state.shoot.id;
    const current = () => !signal.aborted && stateRef.current?.shoot.id === projectKey;
    const frameNow = (id: string) => (current() ? stateRef.current?.frames.find((frame) => frame.id === id && frame.removedAt == null) : undefined);
    const defaults = createDefaultSizes();
    const leanings = editStyleOn ? learnedLeanings(loadEditStyle()) : [];
    const framings: { photoId: string; sizeIds: string[]; maxLongestEdgePx?: number }[] = [];
    // True once any photo was saved in its own ticked formats: the outcome then counts files, not Instagram photos.
    let ownFormats = false;
    const lines: string[] = [];
    say(words.start(ids.length));
    try {
      for (const id of ids) {
        const frame = frameNow(id);
        if (!frame) continue;
        try {
          // 1. The look. Only a photo with no edit and no history gets Auto: an existing look is kept as it is.
          let found: AutoRun | null = null;
          let editLine = words.keptEdit;
          if (!frame.edit && !frame.editHistory?.steps.length) {
            const deps: FinishDeps = {
              frame: frameNow,
              auto: async (examined, autoSignal) => {
                const result = await runAuto(examined, source, autoSignal, leanings);
                if (result && !isAutoUnavailable(result)) found = result;
                return result;
              },
              // The same second opinion Finish best and Auto-pilot ask: a clear no holds the photo. No model, no opinion.
              holds: async (autoRun) => {
                if (!hasLocalVision()) return false;
                const candidate = guardianOrder(autoRun.candidates, autoRun.plan.proposal).find((item) => item.edit === autoRun.plan.proposal);
                if (!candidate) return false;
                const opinion = await askOnDeviceGuardian(candidate.after, 'editNatural');
                return guardResult('apply', opinion ? [opinion] : []).status !== 'apply';
              },
              // A 1,080-pixel copy is five to eight times smaller than the photo, which averages noise away, so the
              // full-size noise pass is not run here. Enhance and Finish best still offer it for the photo itself.
              denoise: async () => null,
              commit: async (examined, edit, why, at) => {
                const latest = stateRef.current;
                if (!latest || !current()) return false;
                const next = commitFinishEdit(latest, projectKey, examined, edit, at, why);
                if (next === latest) return false;
                stateRef.current = next;
                mutate((live) => commitFinishEdit(live, projectKey, examined, edit, at, why));
                return true;
              },
              now: () => Date.now(),
            };
            const result = await finishOne(id, frame.filename, deps, signal);
            editLine = result.state === 'applied' ? words.autoApplied : result.state === 'skipped' ? '' : result.why;
          }
          if (!current()) return;

          // 2. The frame, from the photo as it is now.
          const latest = frameNow(id);
          if (!latest) continue;
          const known = (found as AutoRun | null)?.cropSuggestion?.box ?? null;
          const seen = await lookAt(latest, source, signal, known);
          if (!current()) return;
          const at = Date.now();
          // Written from the photo as it is at write time, so a change made in between is never overwritten.
          const store = (reframe: (entry: PhotoFrame) => PhotoFrame) => {
            const apply = (live: CullingState): CullingState => (live.shoot.id !== projectKey ? live : {
              ...live, shoot: { ...live.shoot, lastUpdatedAt: at },
              frames: live.frames.map((entry) => (entry.id === id && entry.removedAt == null ? reframe(entry) : entry)),
            });
            if (stateRef.current) stateRef.current = apply(stateRef.current);
            mutate(apply);
          };
          // The person's own formats come first: every format ticked on this photo, each framed round the subject.
          const ticked = seen ? frameTickedFormats(latest, defaults, seen, seen.subject, at) : null;
          if (seen && ticked) {
            if (ticked.frame !== latest) store((entry) => frameTickedFormats(entry, defaults, seen, seen.subject, at)?.frame ?? entry);
            framings.push({ photoId: id, sizeIds: ticked.formats.map((item) => item.sizeId) });
            ownFormats = true;
            if (ids.length === 1) lines.push(...[editLine, formatsLine(ticked.formats)].filter(Boolean));
            continue;
          }
          // Nothing ticked: one Instagram shape is picked for the picture.
          const framing = seen ? frameForInstagram(latest, defaults, seen, seen.subject, at) : null;
          // No file for this photo. An Auto edit made a moment ago stays (it is in History), and that is said too.
          if (!seen || !framing) { lines.push(...[editLine === words.autoApplied ? editLine : '', words.failed(latest.filename)].filter(Boolean)); continue; }
          if (framing.frame !== latest) store((entry) => frameForInstagram(entry, defaults, seen, seen.subject, at)?.frame ?? entry);
          framings.push({ photoId: id, sizeIds: [framing.sizeId], ...(framing.maxLongestEdgePx ? { maxLongestEdgePx: framing.maxLongestEdgePx } : {}) });
          if (ids.length === 1) lines.push(...[editLine, frameLine(framing.plan, framing.keptOwnCrop)].filter(Boolean));
        } catch (error) {
          if (signal.aborted) return;
          lines.push(words.failed(frame.filename));
        }
      }
      if (!current()) return;
      if (lines.length) say(lines.join(' '));
      if (!framings.length) return;
      // 3. The files: one ordinary export, each photo in its own formats. The desktop app asks for a folder once;
      // elsewhere each file downloads. The workspace says "queued", then its own result; when that result is "done"
      // the last word is ours: how many were saved and what was done, which its short notice would otherwise replace.
      // With ticked formats that count is the export's own count of files; with only picked Instagram shapes it is photos.
      const destination = isDesktopApp() && !isMobileShell() ? 'local-folder' : 'local-individual';
      const count = framings.length;
      const mixed = ownFormats;
      await runExport(instagramRequest(framings, destination), (result, files) => {
        if (result === 'done') say([mixed ? engineText.workspace.exportDone(files) : words.saved(count), ...lines].join(' '));
      });
    } finally {
      if (working.current === controller) { working.current = null; setBusy(false); }
    }
  }, [stateRef, mutate, provider, editStyleOn, say, runExport]);

  return useMemo(() => ({ run }), [run]);
}
