import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { newId } from '../../core/ids';
import { engineText } from '../../i18n/areas/engine';
import { v2Text } from '../../i18n/areas/v2';
import { SIMILAR_MASK_PREFIX, createSubjectMask, framingKey, type Mask } from '../../core/maskTypes';
import { DEFAULT_FRAMING, drawFramedPhoto, framedSize } from '../../core/photoFraming';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { isHeifFile, isRawPreviewFile } from '../../core/rawFormats';
import { samConfidence, samMaskDetail, samMaskToGrid, tapSelectPrompt } from '../../core/tapSelectMask';
import { isWholeSubjectPrompt } from '../../core/efficientSam';
import type { CullingState, PhotoFrame } from '../../core/types';
import type { BrowserPreviewProvider } from '../../providers/browserPreviewProvider';
import { loadExportSource } from '../../providers/browserExport';
import { loadImage } from '../../providers/loadImage';
import { downloadTapSelect, encodePhoto, isPhotoEncoded, selectSubjects, tapSelectStatus } from '../../providers/tapSelect';
import { engineScheduler } from '../../core/engineScheduler';
import type { TapPoint, TapSelectState } from '../ui/contract';
import { canAddMask } from './maskOps';
import { LARGE_SHARE, OBJECT_SHARE_CAP, SIMILAR_EDGE } from '../../core/similarArea';
import { similarArea } from '../../providers/similarArea';
import { selectSimilarText } from '../../i18n/areas/selectSimilar';
import { previewOn } from '../../core/previewFeatures';

/** The photo is read at most this size on the long edge; the model itself works at 1024. */
const READ_EDGE = 2048;
/** The photo's identity and framing: one reading per original and crop. */
const keyOf = (frame: PhotoFrame) => `${frame.stableKey}|${frame.originalSha256 ?? ''}|${framingKey(frame.framing ?? DEFAULT_FRAMING)}`;
/** How long a photo stays on screen before it is read ahead for tap to select, so flicking through photos reads none. */
export const PREPARE_AFTER_MS = 1500;
/** While other heavy work runs, look again this often. */
export const PREPARE_RETRY_MS = 5000;

interface Deps {
  stateRef: MutableRefObject<CullingState | null | undefined>;
  provider: MutableRefObject<BrowserPreviewProvider | null | undefined>;
  /** `ownStep` keeps the edit as its own History step, never merged with a quick edit before it. */
  editFrames: (ids: string[], change: (frame: PhotoFrame) => PhotoEdit | undefined, why?: undefined, ownStep?: boolean) => void;
  setNotice: (notice: string) => void;
  /** The photo open in the editor, or null. With the pack installed it is read ahead, so a tap answers at once. */
  onScreen?: string | null;
}

/**
 * Tap-to-select on the V2 canvas with the optional EfficientSAM-Ti pack (src/providers/tapSelect.ts). The photo is read
 * once (about half a minute in single-thread WASM), then every tap updates the active subject's own reversible subject
 * mask in a fraction of a second. With the pack installed, the photo open in the editor is read ahead in the background
 * (in a worker, only while no other heavy work runs), so the first tap usually answers at once. Each tap is one undo step. Taps live only for this session; the saved recipe holds
 * the resulting outline, so reopening needs no model.
 *
 * Select similar area (preview `selectSimilar`, off by default) is offered whenever the pack is not ready. It never runs
 * the pack: the photo is drawn once at up to SIMILAR_EDGE and handed to a worker (src/providers/similarArea.ts), and each
 * tap rebuilds the area from all of its taps (adds minus removes) by colour and brightness. Its masks are stored with
 * low confidence and marked approximate. Each tap is saved as its own History step (never merged with a quick edit
 * before it), and a tap after Undo starts from the taps that made the mask now shown.
 */
export function useTapSelect({ stateRef, provider, editFrames, setNotice, onScreen = null }: Deps) {
  const [state, setState] = useState<TapSelectState>({ pack: 'unavailable' });
  const live = useRef<{ photoId: string; engine: 'model' | 'similar'; key: string; size: { w: number; h: number }; framing: string; framed: HTMLCanvasElement } | null>(null);
  /** Each start gets a number; a reading that finishes after a newer start changes nothing. */
  const startCount = useRef(0);
  /** Select similar area: per mask, each saved outline and how many taps made it, so a tap after Undo starts from there. */
  const similarSaves = useRef(new Map<string, { taps: number; grid: string }[]>());
  const sessionRef = useRef<TapSelectState['session']>(undefined);
  sessionRef.current = state.session;

  useEffect(() => {
    let cancelled = false;
    tapSelectStatus().then(pack => { if (!cancelled) setState(current => current.pack === 'downloading' ? current : { ...current, pack }); })
      .catch(() => { if (!cancelled) setState(current => ({ ...current, pack: 'unavailable' })); });
    return () => { cancelled = true; };
  }, []);

  const download = useCallback(() => {
    setState(current => ({ ...current, pack: 'downloading', downloadProgress: 0, message: undefined }));
    downloadTapSelect((fraction) => setState(current => ({ ...current, downloadProgress: fraction })))
      .then(() => setState(current => ({ ...current, pack: 'ready', downloadProgress: 1 })))
      .catch((error: unknown) => setState(current => ({ ...current, pack: 'failed',
        message: error instanceof Error ? error.message : 'The tap-to-select download did not finish. Nothing was changed.' })));
  }, []);

  /** Read one photo for tap to select (or join a reading already running for it). The same path for a tap and a read-ahead. */
  /** The stored screen develop, else the picture shown now; null when there is neither. */
  const screenSizePicture = useCallback(async (frame: PhotoFrame): Promise<HTMLImageElement | null> => {
    const source = provider.current!;
    const review = (await source.developedReview(frame).catch(() => null))?.review;
    if (review) {
      const url = URL.createObjectURL(review);
      try { return await loadImage(url); } finally { URL.revokeObjectURL(url); }
    }
    const shown = await source.getFullPreviewUrl(frame, 'selected').catch(() => '');
    return shown ? loadImage(shown).catch(() => null) : null;
  }, [provider]);

  /** The framed photo at most `edge` on the long edge. */
  const framedPicture = useCallback(async (frame: PhotoFrame, edge: number) => {
    const framing = frame.framing ?? DEFAULT_FRAMING;
    // A mask needs the photo's shape and content at READ_EDGE (2,048 px), not export-grade pixels. For a RAW or HEIF the
    // stored 2,200 px screen develop, or else the picture already shown, is enough: a full 45 MP develop took most of the
    // "Reading the photo once" wait. Only when neither exists is the full source developed.
    const image = isRawPreviewFile(frame.filename) || isHeifFile(frame.filename)
      ? await screenSizePicture(frame) ?? await loadExportSource(frame, provider.current!)
      : await loadExportSource(frame, provider.current!);
    const { width, height } = framedSize(image.naturalWidth, image.naturalHeight, framing);
    const framed = document.createElement('canvas');
    drawFramedPhoto(image, framed, framing, { scale: Math.min(1, edge / Math.max(width, height)) });
    return { framed, framing: framingKey(framing) };
  }, [provider, screenSizePicture]);

  const readPhoto = useCallback(async (frame: PhotoFrame) => {
    const key = keyOf(frame);
    const { framed, framing } = await framedPicture(frame, READ_EDGE);
    return { key, size: await encodePhoto(framed, key), framing, framed };
  }, [framedPicture]);

  /**
   * Select similar area: the framed photo's own pixels, handed to its worker once. No model is loaded or run. `current`
   * is asked after the pixels are read and before they are handed over, so a reading a newer start has overtaken never
   * replaces that newer photo in the worker. Null when it was overtaken.
   */
  const readForSimilar = useCallback(async (frame: PhotoFrame, current: () => boolean) => {
    const key = keyOf(frame);
    const { framed, framing } = await framedPicture(frame, SIMILAR_EDGE);
    const context = framed.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error(selectSimilarText.failed);
    const pixels = context.getImageData(0, 0, framed.width, framed.height);
    if (!current()) return null;
    await similarArea.prepare(key, framed.width, framed.height, pixels.data);
    return { key, size: { w: framed.width, h: framed.height }, framing, framed };
  }, [framedPicture]);

  // Read ahead: the photo open in the editor, once it has stayed there a moment and no other heavy work is running.
  // Not a scheduler job on purpose: with free memory unknown the scheduler runs one heavy job at a time and cannot stop
  // one midway, so a half-minute reading would hold up "Find subject" or an export. The reading runs in a worker, so it
  // never blocks the interface; it only shares the processor, and it waits while the scheduler is busy.
  useEffect(() => {
    if (state.pack !== 'ready' || !onScreen || state.session) return;
    let stopped = false;
    let timer = 0;
    const attempt = () => {
      if (stopped) return;
      const frame = stateRef.current?.frames.find(candidate => candidate.id === onScreen && !candidate.removedAt);
      if (!frame || !provider.current || isPhotoEncoded(keyOf(frame))) return;
      const busy = engineScheduler.runningResourceCount();
      if (busy.cpu + busy.gpu > 0) { timer = window.setTimeout(attempt, PREPARE_RETRY_MS); return; }
      void readPhoto(frame).catch(() => undefined); // a failure here is retried when the person taps, with its own message
    };
    timer = window.setTimeout(attempt, PREPARE_AFTER_MS);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [state.pack, state.session, onScreen, stateRef, provider, readPhoto]);

  const start = useCallback((photoId: string, engine: 'model' | 'similar' = 'model') => {
    const frame = stateRef.current?.frames.find(candidate => candidate.id === photoId && !candidate.removedAt);
    if (!frame || !provider.current) return;
    if (engine === 'similar' && !previewOn('selectSimilar')) return;
    // Already read ahead: ready at once. Otherwise this joins the reading if one is running.
    const ready = engine === 'model' && isPhotoEncoded(keyOf(frame));
    const count = ++startCount.current;
    const current = () => startCount.current === count;
    // A reading of this same photo for the pack is kept while the new one runs (as before); any other is let go, so a
    // tap can never use another photo's (or the other tool's) reading.
    const kept = live.current;
    if (kept && (engine === 'similar' || kept.engine !== engine || kept.photoId !== photoId || kept.key !== keyOf(frame))) live.current = null;
    if (engine === 'similar') similarSaves.current.clear();
    setState(current => ({ ...current, message: undefined, session: {
      photoId, phase: ready ? 'ready' : 'reading', mode: 'add', subjects: [], active: 0,
      ...(engine === 'similar' ? { engine, scope: 'object' as const } : {}) } }));
    void (async () => {
      const read = await (engine === 'similar' ? readForSimilar(frame, current) : readPhoto(frame));
      // Overtaken by a newer start (perhaps on another photo): this reading is not used.
      if (!read || !current()) return;
      live.current = { photoId, engine, ...read };
      setState(current => current.session?.photoId === photoId ? { ...current, session: { ...current.session, phase: 'ready' } } : current);
    })().catch((error: unknown) => {
      if (!current()) return;
      live.current = null;
      setState(current => current.session?.photoId === photoId ? { ...current,
        message: engine === 'similar' ? selectSimilarText.failed
          : error instanceof Error ? error.message : 'Tap to select could not read this photo. Nothing was changed.',
        session: { ...current.session, phase: 'failed' } } : current);
    });
  }, [stateRef, provider, readPhoto, readForSimilar]);

  /**
   * Select similar area: rebuild the area from all of its taps in the worker, and store it as its own History step. A
   * tap that spread too far, or left nothing, changes nothing and is taken back off the list.
   */
  const similarTap = useCallback((photoId: string, reading: { key: string; framing: string }, subject: { maskId: string; taps: TapPoint[] }, taps: TapPoint[]) => {
    // The session this tap belongs to: Done, or a new start, makes its answer stale.
    const count = startCount.current;
    const stale = () => startCount.current !== count || sessionRef.current?.photoId !== photoId || live.current?.key !== reading.key;
    const settle = (keep: boolean) => setState(current => {
      const now = current.session;
      if (!now || now.photoId !== photoId || stale()) return current;
      if (keep) return { ...current, session: { ...now, phase: 'ready' } };
      const at = now.subjects.findIndex(item => item.maskId === subject.maskId);
      const subjects = at < 0 ? now.subjects
        : subject.taps.length ? now.subjects.map((item, index) => index === at ? { ...item, taps: subject.taps } : item)
          : now.subjects.filter((_, index) => index !== at);
      return { ...current, session: { ...now, subjects, phase: 'ready' } };
    });
    void similarArea.select(reading.key, taps).then((result) => {
      // The session moved on (Done, or another photo) while this answered: nothing is saved.
      if (stale()) return;
      if (result.refused === 'spreads') { settle(false); setNotice(selectSimilarText.spreads(Math.round(OBJECT_SHARE_CAP * 100))); return; }
      if (result.mask.coverage === 0) { settle(false); setNotice(selectSimilarText.nothing); return; }
      settle(true);
      // Low confidence and approximate, always: an area of similar colour and brightness, never an outline of anything.
      const mask: Mask = { ...createSubjectMask(subject.maskId, samMaskToGrid(result.mask), reading.framing, 'low', samMaskDetail(result.mask)),
        feather: 0.3, approximate: true };
      // Its own History step, so two quick taps (or a tap and a slider) are never one Undo.
      saveOutline(photoId, reading.framing, mask, true);
      const saves = similarSaves.current.get(subject.maskId) ?? [];
      similarSaves.current.set(subject.maskId, [...saves.slice(-31), { taps: taps.length, grid: mask.grid.data }]);
      if (result.share > LARGE_SHARE) setNotice(selectSimilarText.large(Math.round(result.share * 100)));
    }).catch(() => {
      if (stale()) return;
      settle(false);
      setNotice(selectSimilarText.failed);
    });
  }, [editFrames, setNotice]);

  /**
   * Select similar area: the taps that made the mask shown now. After Undo (or Redo) the mask shows an earlier (or later)
   * tap's area, so the list is cut back to the taps that made it; with the mask gone, the area starts afresh.
   */
  const similarTapsNow = (frame: PhotoFrame | undefined, subject: { maskId: string; taps: TapPoint[] }): TapPoint[] => {
    const mask = frame?.edit?.masks?.find(item => item.id === subject.maskId);
    if (!mask || mask.kind !== 'subject') return [];
    const save = [...(similarSaves.current.get(subject.maskId) ?? [])].reverse().find(item => item.grid === mask.grid.data);
    return save ? subject.taps.slice(0, save.taps) : subject.taps;
  };

  const tap = useCallback((photoId: string, point: TapPoint) => {
    const session = sessionRef.current;
    const reading = live.current;
    if (!session || session.photoId !== photoId || !reading || (session.phase !== 'ready' && session.phase !== 'working')) return;
    // The reading must be this photo's, and for this tool.
    if (reading.photoId !== photoId || reading.engine !== (session.engine === 'similar' ? 'similar' : 'model')) return;
    const add = point.add && session.mode === 'add';
    const frame = stateRef.current?.frames.find(candidate => candidate.id === photoId);
    const similar = session.engine === 'similar';
    const listed = session.subjects[session.active];
    const existing = listed && similar ? { ...listed, taps: similarTapsNow(frame, listed) } : listed;
    // A new subject begins with a tap that adds; a remove tap needs something to remove from.
    if ((!existing || !existing.taps.length) && !add) return;
    if ((!existing || (similar && !existing.taps.length)) && !canAddMask(frame?.edit?.masks)) { setNotice(engineText.workspace.masksFull); return; }
    // One tap at a time for Select similar area: each answer rebuilds the area from the full list of taps.
    if (similar && session.phase === 'working') return;
    const subject = existing ?? { maskId: similar ? `${SIMILAR_MASK_PREFIX}${newId()}` : newId(), taps: [] };
    const taps = [...subject.taps, { x: point.x, y: point.y, add, ...(similar ? { scope: session.scope ?? 'object' } : {}) }];
    const subjects = [...session.subjects];
    subjects[session.active] = { ...subject, taps };
    setState(current => ({ ...current, session: { ...session, subjects, phase: 'working' } }));
    if (similar) { similarTap(photoId, reading, subject, taps); return; }
    const prompt = tapSelectPrompt(taps, reading.size);
    void selectSubjects(reading.key, [prompt]).then(([result]) => {
      setState(current => current.session ? { ...current, session: { ...current.session, phase: 'ready' } } : current);
      if (!result || result.coverage === 0) { setNotice(engineText.workspace.tapNothingSelected); return; }
      const grid = samMaskToGrid(result);
      const detail = samMaskDetail(result);
      const confidence = samConfidence(result.score);
      const mask: Mask = { ...createSubjectMask(subject.maskId, grid, reading.framing, confidence, detail), feather: 0.3 };
      saveOutline(photoId, reading.framing, mask);
      // A first tap selects the whole subject: with the fine-edge pack (desktop), its finer edge replaces the outline,
      // only when both models found the same subject, and only while no later tap has changed this subject.
      if (!isWholeSubjectPrompt(prompt)) return;
      // In a background worker (src/providers/fineEdgeMask.ts), so the photo can be worked on while it runs; the panel
      // says so meanwhile. Skipped, in plain words, when there is not enough free memory for it.
      const setRefining = (refining: boolean) => setState(current => current.session?.photoId === photoId
        ? { ...current, session: { ...current.session, refining } } : current);
      void import('../../providers/fineEdgeMask').then(async (m) => {
        if (await m.fineEdgeStatus() !== 'ready') return;
        setRefining(true);
        try {
          const refined = await m.refineSubjectGrid(reading.framed, grid, detail).catch((problem: unknown) => {
            if (problem instanceof m.FineEdgeSkipped) setNotice(v2Text.tapSelect.refineSkipped);
            return null;
          });
          if (!refined) return;
          const now = sessionRef.current?.subjects.find(item => item.maskId === subject.maskId);
          if (!now || now.taps.length !== 1) return;
          saveOutline(photoId, reading.framing, { ...createSubjectMask(subject.maskId, refined.grid, reading.framing, confidence, refined.detail), feather: 0.3 });
        } finally {
          setRefining(false);
        }
      }).catch(() => undefined);
    }).catch((error: unknown) => {
      setState(current => current.session ? { ...current, session: { ...current.session, phase: 'ready' } } : current);
      setNotice(error instanceof Error ? error.message : engineText.workspace.tapNotAnswered);
    });
  }, [stateRef, editFrames, setNotice, similarTap]);

  /** Put one subject's outline on its mask layer, keeping the person's own adjustments and switches on that layer. */
  const saveOutline = useCallback((photoId: string, framing: string, mask: Mask, ownStep = false) => {
      editFrames([photoId], (latest) => {
        if (framingKey(latest.framing ?? DEFAULT_FRAMING) !== framing) return latest.edit;
        const masks = latest.edit?.masks ?? [];
        const kept = masks.find(item => item.id === mask.id);
        // Keep the person's own adjustments and switches on an existing layer; only its outline changes.
        const next = kept ? { ...mask, edit: kept.edit, invert: kept.invert, hidden: kept.hidden, limit: kept.limit, feather: kept.feather } as Mask : mask;
        if (!kept && !canAddMask(masks)) return latest.edit;
        return { ...(latest.edit ?? DEFAULT_EDIT), masks: kept ? masks.map(item => item.id === mask.id ? next : item) : [...masks, next] };
      }, undefined, ownStep);
  }, [editFrames]);

  const setMode = useCallback((mode: 'add' | 'remove') => setState(current => current.session ? { ...current, session: { ...current.session, mode } } : current), []);
  const newSubject = useCallback(() => setState(current => current.session
    ? { ...current, session: { ...current.session, mode: 'add', active: current.session.subjects.length } } : current), []);
  const setScope = useCallback((scope: 'object' | 'background') => setState(current => current.session?.engine === 'similar'
    ? { ...current, session: { ...current.session, scope } } : current), []);
  const finish = useCallback(() => {
    if (sessionRef.current?.engine === 'similar') {
      similarArea.forget();
      similarSaves.current.clear();
      startCount.current += 1; // a reading still running for this session is not used
      live.current = null;
    }
    setState(current => ({ ...current, session: undefined }));
  }, []);

  // Select similar area is offered (a preview, off by default) whenever the pack is not ready to use.
  const similarOn = previewOn('selectSimilar');
  const shown = useMemo<TapSelectState>(() => ({ ...state, similar: similarOn && state.pack !== 'ready' }), [state, similarOn]);

  const actions = useMemo(() => ({ downloadTapSelect: download, startTapSelect: start, tapSelectAt: tap, setTapSelectMode: setMode,
    setTapSelectScope: setScope, newTapSubject: newSubject, finishTapSelect: finish }),
    [download, start, tap, setMode, setScope, newSubject, finish]);
  return { state: shown, actions };
}
