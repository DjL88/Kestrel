/**
 * The Share place (package P7): Formats | Carousel | Collage | Video over the picks.
 *
 * Formats is V2's Formats canvas: every shape of the photo as a large preview on one pannable, zoomable canvas, framed
 * round the subject inside the base frame (Edit's Frame tab); drag to reframe, double-click resets, Fit all, + Add a
 * shape. Each shape has Clean | With overlay versions. The finishing panel (Overlay | Watermark | Border, Apply to)
 * sits in the dock wrapper (right, left, floating or collapsed; the sheet on a phone). Every change is one Undo step,
 * on the top bar's Undo and Redo (or Ctrl/Cmd+Z). Saving is full size, never enlarged; see shareSave.ts.
 *
 * Kept and repeated (V2 parity, 1 Dec 2026): each photo's set-up and finish stays with the photo after a reload
 * (shareKeep.ts); "Save as: Files | ZIP"; "At each platform's size" (stated on every social format, off by default);
 * "Save again" repeats the last Formats save with today's edits and settings (V2's Export again).
 *
 * Video (owner-approved wireframes, 30 Nov 2026): a short silent MP4 of the photo or the picks, saved as an engine job in
 * the Jobs bar (VideoView.tsx, videoSave.ts). "Also show on the Formats canvas" puts a ▶ card beside the shapes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { drawnRows } from '../../../core/overlayRows';
import { nameWordOptions, useNameRulesVersion } from '../../../v2/ui/utils/nameRules';
import { alignPlace, changeShapeFinish, copyOverlay, overtypeRows, pasteOverlay, safeAreaFor, type HAlign, type OverlayClip, type VAlign } from '../../../core/overlayPlace';
import {
  addShape, applyFinish, duplicateShape, finishOf, photoShare, removeShape, scopeCount, selectedFinishShapes, setOverride, setSelected, setSharePlace, setVersion, withMarkLock,
  type ApplyScope, type ShareFinish,
} from '../../../core/shareDoc';
import { usePlanState } from '../plans';
import { SHARE_PRESETS, parseRatio, planShape, platformPixels, printSizeName, type SharePreset, type SharePresetId } from '../../../core/shareShapes';
import type { V3Engine, V3Photo, V3Snapshot } from '../../contract';
import { CommitSlider } from '../CommitSlider';
import { DockLayout } from '../dock/DockLayout';
import { exportableByDefault, picksInOrder } from '../filters';
import { Icon } from '../Icons';
import { shareSaveProgressWords } from '../jobs';
import { PlacePrimary, PlaceTitle, useRegisterCommands, useSay, useShell, useShellLayout } from '../shellContext';
import { Sheet } from '../Sheet';
import { PrintPhoto } from './PrintPhoto';
import { isMobileShell } from '../../../providers/desktopShell';
import { collagePage } from '../../../core/collage';
import { isEngineFile, layoutPhoto, overlayDrawn, photoBase, photoFacts, photoOutputs, WHOLE, type PhotoBase } from '../sharePlan';
import { placeLine, sharePlace } from '../placeWords';
import { T, known, num, percent, say } from '../text';
import { CarouselPanelControls, CarouselView, DEFAULT_CAROUSEL, carouselPanels, usableMark, type CarouselSettings } from './CarouselView';
import { CollagePanelControls, CollageView, pageName, startCollage, type CollageState } from './CollageView';
import { FinishPanel, type FinishTab } from './FinishPanel';
import { FormatsCanvas, shapeName, type PartWhere } from './FormatsCanvas';
import { SocialPresetPicker } from './SocialPresetPicker';
import { colourOf, loadImage, type DrawSource } from './shareDraw';
import { countFiles, saveCollage, saveCollagePdf, sharePrintJpeg, startCarouselSave, startShareSave, type SaveProgress } from './shareSave';
import { pdfCheck } from '../collageEdit';
import { cameraDetailsFor, cameraDetailsPatch, rememberSave, useKeptShares, useLastSave, useShareHistory, useSharePrefs } from './shareState';
import { useReducedMotion } from '../useMedia';
import { picturesFor } from '../videoPlan';
import { useShareView, useVideoFor } from './shareView';
import { shareKey } from '../shareKeep';
import { restoredPhotoKey } from '../../engine/projectBackup';
import { VideoCard, VideoPanelControls, VideoView, useVideoPreview, type VideoSupport } from './VideoView';
import { startVideoJob, videoSupport } from './videoSave';
import { useCloudSave } from './CloudConfirm';
import './formatBoard.css';
import './formatActions.css';
import './share.css';
import './formatPicker.css';
// V2's favourite fonts for overlay rows and signatures, bundled (SIL OFL) so a font looks the same offline and in every
// file. Inter and Plus Jakarta Sans load with the app.
import '@fontsource/playfair-display/latin-400.css';
import '@fontsource/playfair-display/latin-700.css';
import '@fontsource/outfit/latin-400.css';
import '@fontsource/outfit/latin-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import '@fontsource/fraunces/latin-400.css';
import '@fontsource/fraunces/latin-700.css';
import '@fontsource/cormorant-garamond/latin-400.css';
import '@fontsource/cormorant-garamond/latin-700.css';
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-700.css';
import '@fontsource/lora/latin-400.css';
import '@fontsource/lora/latin-700.css';
import '@fontsource/oswald/latin-400.css';
import '@fontsource/oswald/latin-700.css';
import '@fontsource/caveat/latin-400.css';
import { ClientPicks } from './ClientPicks';
import { DriveShare } from './DriveShare';
import '@fontsource/caveat/latin-700.css';

type Mode = 'formats' | 'carousel' | 'collage' | 'video';

const hasStillSaves = (jobs: V3Snapshot['jobs']) =>
  jobs.some((job) => job.kind === 'share' && (job.status === 'running' || job.status === 'paused'));

function usePreview(photo: V3Photo | null): HTMLImageElement | null {
  const url = photo ? photo.edit.afterUrl ?? photo.thumbUrl : null;
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    let live = true;
    if (!url) { setImage(null); return undefined; }
    void loadImage(url).then((img) => { if (live) setImage(img); }, () => { if (live) setImage(null); });
    return () => { live = false; };
  }, [url]);
  return image;
}

/** Every own logo used on a photo's shapes, loaded once. */
function useMarks(datas: readonly string[]): ReadonlyMap<string, HTMLImageElement> {
  const key = [...new Set(datas)].sort().join('\n');
  const [marks, setMarks] = useState<ReadonlyMap<string, HTMLImageElement>>(new Map());
  useEffect(() => {
    let live = true;
    const list = key ? key.split('\n') : [];
    void Promise.all(list.map((d) => loadImage(d).then((img) => [d, img] as const, () => null))).then((pairs) => {
      if (live) setMarks(new Map(pairs.filter((p): p is readonly [string, HTMLImageElement] => !!p)));
    });
    return () => { live = false; };
  }, [key]);
  return marks;
}

export function ShareScreen({ engine, snapshot, startId = null, onCurrent, projectId = null, projectTitle = '' }: {
  engine: V3Engine;
  snapshot: V3Snapshot;
  /** The open project: choices kept per project (Include camera details) are read and written for it. */
  projectId?: string | null;
  /** The open project's title, used to name its folder when shared on the person's own drive. */
  projectTitle?: string;
  /** The photo you were on in Choose or Edit: Share opens on it while it is a pick. */
  startId?: string | null;
  onCurrent?: (id: string) => void;
}) {
  const layout = useShellLayout();
  const { openJobs } = useShell();
  const phone = layout === 'phone';
  const tell = useSay();
  const cloudSave = useCloudSave(tell);
  const picks = useMemo(() => picksInOrder(snapshot.photos), [snapshot.photos]);
  const ready = useMemo(() => picks.filter(exportableByDefault), [picks]);
  const allIds = useMemo(() => picks.map((p) => p.id), [picks]);
  const [mode, setMode] = useShareView<Mode>('mode', 'formats');
  const [currentId, setCurrentId] = useShareView<string | null>('current', startId ?? null);
  useEffect(() => { if (startId) setCurrentId(startId); }, [startId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (currentId && picks.some((p) => p.id === currentId)) onCurrent?.(currentId); }, [currentId]); // eslint-disable-line react-hooks/exhaustive-deps
  const index = Math.max(0, picks.findIndex((p) => p.id === currentId));
  const current = picks[index] ?? null;
  const history = useShareHistory();
  const { doc: storedDoc, change } = history;
  // Basic (plans switch on): every shape carries the InFlight kite; the stored document and its Undo are untouched.
  const markLocked = usePlanState().markLocked;
  const doc = useMemo(() => withMarkLock(storedDoc, markLocked), [storedDoc, markLocked]);
  const [prefs, setPrefs] = useSharePrefs();
  // Each photo's set-up comes back after a reload, and every change is kept (shareKeep.ts).
  useKeptShares(picks, storedDoc);
  const lastSave = useLastSave();
  const [tab, setTab] = useShareView<FinishTab>('tab', 'overlay');
  const [scope, setScope] = useShareView<ApplyScope>('scope', 'selected');
  const [focus, setFocus] = useShareView<string | null>('focus', 'frame');
  // Finishing targets are a selection for this editing session, not a Save or Undo preference.
  const [finishSelection, setFinishSelection] = useState<ReadonlyMap<string, readonly string[]>>(() => new Map());
  /** Copy on a shape: its text and watermark, kept while Share is open, to paste on other shapes and photos. */
  const [clip, setClip] = useState<OverlayClip | null>(null);
  /** The panel's Type on photo: which shape opens its typing box (n changes each press). */
  const [typing, setTyping] = useState<{ shapeId: string; n: number } | null>(null);
  /** Where each shape's text and mark were last drawn (fractions of the photo), for Line up. Not state: drawing never re-renders. */
  const wheres = useRef(new Map<string, { text: PartWhere | null; mark: PartWhere | null }>());
  const [adding, setAdding] = useState(false);
  const [print, setPrint] = useState<{ name: string; shape: string; make: (signal: AbortSignal) => Promise<Blob> } | null>(null);
  const [which, setWhich] = useShareView<'this' | 'all'>('which', 'all');
  const [carousel, setCarousel] = useShareView<CarouselSettings>('carousel', DEFAULT_CAROUSEL);
  const [collage, setCollage] = useShareView<CollageState | null>('collage', null);
  const [video, setVideo, resetVideo] = useVideoFor(current ? (current.backupProjectId ? restoredPhotoKey(current.backupProjectId, shareKey(current)) : shareKey(current)) : null);
  const [support, setSupport] = useState<VideoSupport>({ state: 'checking' });
  const reducedMotion = useReducedMotion();
  const [progress, setProgress] = useState<SaveProgress | null>(null);
  const [running, setRunning] = useState(false);
  /** The Jobs item of the last Formats or Carousel save: one progress bar for every photo and file in it. */
  const [jobId, setJobId] = useState<string | null>(null);
  const job = jobId ? snapshot.jobs.find((j) => j.id === jobId) ?? null : null;
  /** A Formats save's closing words, counted in files and photos, once its job ends. */
  const [endWords, setEndWords] = useState<{ jobId: string; words: string } | null>(null);
  const jobRunning = !!job && (job.status === 'running' || job.status === 'paused');
  const stillSaving = hasStillSaves(snapshot.jobs);
  // A save that starts brings its progress line into view (release walkthrough, 1 Dec: on a phone it was below the
  // fold, so a 13 s save showed nothing where the person was looking). No smooth scroll under calm or reduced motion.
  useEffect(() => {
    if (!jobId && !running) return;
    requestAnimationFrame(() => {
      const line = document.querySelector('[data-testid="v3-share-progress"]');
      const calm = document.querySelector('[data-calm-motion="true"]') !== null;
      line?.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
    });
  }, [jobId, running]);
  const stop = useRef<AbortController | null>(null);
  const saveNow = useRef<() => void>(() => {});
  // A collage save belongs to this screen: leaving Share stops it (the message says how many files were saved), so no
  // save runs on unseen. A Formats or Carousel save is a job in the Jobs bar, so it keeps going and is seen there.
  useEffect(() => () => stop.current?.abort(), []);

  useEffect(() => { if (mode === 'collage' && !collage && picks.length) setCollage(startCollage(picks)); }, [mode, collage, picks]);

  // Whether this browser can encode the chosen video shape, asked once per shape while the Video tab is open.
  useEffect(() => {
    if (mode !== 'video') return undefined;
    let live = true;
    setSupport({ state: 'checking' });
    void videoSupport(video.shape).then((got) => { if (live) setSupport(got.ok ? { state: 'ok' } : { state: 'no', reason: got.reason }); });
    return () => { live = false; };
  }, [mode, video.shape]);

  const image = usePreview(current);
  const source: DrawSource | null = useMemo(() => (image ? { image, width: image.naturalWidth, height: image.naturalHeight, rect: WHOLE } : null), [image]);
  const base = useMemo(() => (current ? photoBase(current, image ? { width: image.naturalWidth, height: image.naturalHeight } : null) : null), [current, image]);
  const share = useMemo(() => (current ? photoShare(doc, current.id) : null), [doc, current]);
  const facts = useMemo(() => (current ? photoFacts(current, sharePlace(current, share?.place)) : {}), [current, share]);
  const colour = useMemo(() => (image ? colourOf(image, image.naturalWidth, image.naturalHeight) : null), [image]);
  const marks = useMarks(share ? Object.values(share.finish).map((f) => f.watermark.imageData ?? '').filter(Boolean) : []);
  const focusId = share && focus && share.shapes.some((s) => s.id === focus) ? focus : 'frame';
  const selectedForFinish = useMemo(() => {
    const selected = current ? finishSelection.get(current.id) : undefined;
    return selected && share ? selectedFinishShapes(share, selected, null) : [];
  }, [current?.id, share, finishSelection]); // eslint-disable-line react-hooks/exhaustive-deps
  // The panel's values come from one of its actual targets even if another preview is being inspected.
  const finishShapeId = scope === 'selected' && selectedForFinish.length && !selectedForFinish.includes(focusId)
    ? selectedForFinish[0] : focusId;
  const finish: ShareFinish | null = share ? finishOf(share, finishShapeId) : null;
  // Finishing drafts are only for this canvas. Export, Undo and persistence still read the committed document.
  const previewTarget = useMemo(() => ({ mode, tab, doc, id: current?.id, finishShapeId, scope, selectedForFinish }),
    [mode, tab, doc, current?.id, finishShapeId, scope, selectedForFinish]);
  type FinishDraft = { target: typeof previewTarget; change: (finish: ShareFinish) => ShareFinish };
  const [finishDraft, setFinishDraft] = useState<FinishDraft | null>(null);
  const pendingDraft = useRef<FinishDraft | null>(null);
  const draftFrame = useRef<number | null>(null);
  const cancelDraftFrame = () => {
    if (draftFrame.current !== null) cancelAnimationFrame(draftFrame.current);
    draftFrame.current = null;
    pendingDraft.current = null;
  };
  useEffect(() => cancelDraftFrame, [previewTarget]);
  const previewFinish = (change: FinishDraft['change'] | null) => {
    if (!change) {
      cancelDraftFrame();
      setFinishDraft(null);
      return;
    }
    pendingDraft.current = { target: previewTarget, change };
    if (draftFrame.current !== null) return;
    draftFrame.current = requestAnimationFrame(() => {
      draftFrame.current = null;
      setFinishDraft(pendingDraft.current);
      pendingDraft.current = null;
    });
  };
  const previewShare = useMemo(() => {
    if (!share || !previewTarget.id || finishDraft?.target !== previewTarget) return share;
    const id = previewTarget.id;
    const local = { template: share, photos: { [id]: share }, markLocked };
    // All photos still commits to all photos, but only the photo on screen needs to be drawn while dragging.
    return photoShare(applyFinish(local, id, finishShapeId, scope === 'all-photos' ? 'all-shapes' : scope, finishDraft.change, [], selectedForFinish), id);
  }, [share, previewTarget, finishDraft, markLocked, finishShapeId, scope, selectedForFinish]);
  const layouts = useMemo(() => (previewShare && base ? layoutPhoto(previewShare, base) : []), [previewShare, base]);

  // The video's end rows are the overlay rows of "Your frame" (Formats › Overlay), in words; none when there are none.
  const names = useNameRulesVersion();
  const videoRows = useMemo(() => (share ? drawnRows(finishOf(share, 'frame').overlay, facts, nameWordOptions()).map((r) => r.text) : []), [share, facts, names]);
  // The watermark of "Your frame" (Formats › Watermark): Carousel, Collage and Video offer "Add my watermark" with it.
  const frameMark = share ? finishOf(share, 'frame').watermark : null;
  const shareMark = useMemo(() => usableMark(frameMark, frameMark?.imageData ? marks.get(frameMark.imageData) ?? null : null), [frameMark, marks]);
  const videoPreview = useVideoPreview(video, mode === 'video' ? current : null, picks, reducedMotion, video.overlayEnd ? videoRows.length : 0);

  const go = useCallback((delta: number) => {
    if (!picks.length) return;
    setCurrentId(picks[Math.max(0, Math.min(picks.length - 1, index + delta))].id);
  }, [picks, index]);

  useRegisterCommands({
    'edit.undo': (phase) => { if (phase === 'press') history.undo(); },
    'edit.redo': (phase) => { if (phase === 'press') history.redo(); },
    'photo.next': (phase) => { if (phase === 'press') go(1); },
    'photo.prev': (phase) => { if (phase === 'press') go(-1); },
    'share.save': (phase) => { if (phase === 'press') saveNow.current(); },
  });

  if (!current || !share || !base || !finish) {
    return (
      <section className="v3-empty-screen">
        <Icon name="choose" size={32} />
        <p>{T.shareNoPicks}</p>
      </section>
    );
  }

  // Only This photo opts into preparing a photo as part of its save. The batch covers settled picks only.
  const savePhotos = which === 'this' ? [current] : ready;
  const fileCount = countFiles(doc, savePhotos, prefs.overlayCopy);
  const carouselList = carouselPanels(carousel, current, picks, shareMark);
  // A mixed carousel can still save its supported panels and report the rest. Do not start a job when
  // all its panels would fail fullSource's turn/straighten check (wide and grid repeat the same photo).
  const carouselTurned = mode === 'carousel' && carouselList.length >= 2 && carouselList.every(({ photo }) => photoBase(photo).turned);
  const carouselCanSave = carouselList.length >= 2 && !carouselTurned;

  const run = async (work: (signal: AbortSignal) => Promise<SaveProgress>) => {
    if (running) return;
    const controller = new AbortController();
    stop.current = controller;
    setRunning(true);
    setProgress(null);
    try {
      const done = await work(controller.signal);
      setProgress(done);
      tell(done.failed.length ? 'error' : 'done', [
        done.stopped ? say('saveStopped', { count: done.saved }) : say('saveDone', { count: done.saved }),
        done.inJob ? say('saveInJobs', { count: done.inJob }) : '',
        done.failed.length ? known(done.failed[0].reason) ?? T.msgShareCouldNotDraw : '',
      ].filter(Boolean).join(' '));
    } finally {
      setRunning(false);
      stop.current = null;
    }
  };

  /** The Formats save of these photos (Save, and Save again with the last save's photos). */
  const saveFormats = (ids: readonly string[]) => {
    const photos = picks.filter((p) => ids.includes(p.id));
    if (!photos.length) return;
    rememberSave(photos.map((p) => p.id));
    // Cloud processing off (the default): starts at once on this device. On: asks first (CloudConfirm.tsx).
    cloudSave.save(photos, prefs.file, prefs.quality, (cloud) => {
      setProgress(null);
      const willWait = hasStillSaves(engine.snapshot().jobs);
      // The closing words count files and the photos they come from ("Saved 3 files from 1 photo. Originals untouched.").
      let id = '';
      id = startShareSave(engine, photos, doc, {
        file: prefs.file, quality: prefs.quality, overlayCopy: prefs.overlayCopy, cloud, zip: prefs.into === 'zip', platformSize: prefs.platformSize, cameraDetails: cameraDetailsFor(prefs, projectId), editReceipt: prefs.editReceipt,
      }, (words) => setEndWords({ jobId: id, words }));
      setJobId(id);
      const count = countFiles(doc, photos, prefs.overlayCopy);
      const waitsForReview = photos.some((p) => !['ready', 'left-as-shot'].includes(p.edit.status)
        && photoOutputs(doc, [p], prefs.overlayCopy, sharePlace).some((out) => !isEngineFile(out.shape, photoShare(doc, p.id), out.overlay)));
      tell('info', willWait ? `${T.statusQueued} · ${T.jobWaitingExport}`
        : `${say('shareSavingJob', { count })} ${waitsForReview ? T.shareSaveFirst : ''}`.trim());
    });
  };
  const againIds = lastSave ? lastSave.filter((id) => picks.some((p) => p.id === id)) : [];

  const save = () => {
    if (mode === 'formats') {
      if (fileCount > 0) saveFormats(savePhotos.map((p) => p.id));
    } else if (mode === 'carousel') {
      if (!carouselCanSave) return;
      setProgress(null);
      const willWait = hasStillSaves(engine.snapshot().jobs);
      setJobId(startCarouselSave(engine, carouselList, prefs.quality, prefs.into === 'zip'));
      tell('info', willWait ? `${T.statusQueued} · ${T.jobWaitingExport}` : say('shareSavingJob', { count: carouselList.length }));
    } else if (mode === 'video') {
      startVideoJob(engine, { photo: current, picks: ready, settings: video, reducedMotion, rows: videoRows, mark: shareMark });
      tell('info', T.videoStarted);
    } else if (collage) {
      const byId = new Map(picks.map((p) => [p.id, p]));
      void run((signal) => (collage.output === 'pdf'
        ? saveCollagePdf(engine, collage.doc, collage.pdfSize ?? 'a4', byId, setProgress, collage.bg, signal)
        : saveCollage(engine, collage.doc, collage.page, byId, setProgress, collage.bg, collage.mark ? shareMark : null, signal)));
    }
  };

  const videoPlan = videoPreview.plan && videoPreview.plan.ok ? videoPreview.plan : null;
  const primaryLabel = mode === 'formats'
    ? (fileCount === 0 ? T.saveHeading : fileCount === 1 ? T.saveOneFile : say('saveFiles', { count: fileCount }))
    : mode === 'carousel' ? say('carouselSave', { count: carouselList.length })
      : mode === 'video' ? (phone || !videoPlan || !videoPreview.exact ? T.videoSaveShort : say('videoSave', { width: videoPlan.output.width, height: videoPlan.output.height }))
        : collage?.output === 'pdf' ? say('collageSavePdf', { size: collage.pdfSize === 'a3' ? T.pdfA3 : T.pdfA4 })
          : say('collageSave', { page: collage ? pageName(collage.page) : '' });
  const pdfReady = !collage || collage.output !== 'pdf' || (() => {
    const check = pdfCheck(collagePage(collage.doc), collage.doc.format, collage.pdfSize ?? 'a4', (id) => { const p = picks.find((x) => x.id === id); return p && p.edit.pixels ? photoBase(p) : null; });
    return check.filled > 0 && check.low === 0 && !check.unsupported;
  })();
  const saveBlocked = running || (stillSaving && mode !== 'formats' && mode !== 'carousel');
  const canSave = !saveBlocked && (mode === 'formats' ? fileCount > 0 : mode === 'carousel' ? carouselCanSave
    : mode === 'video' ? support.state === 'ok' && !!videoPlan : !!collage && pdfReady);
  saveNow.current = () => { if (canSave) save(); };

  const printUnavailable = isMobileShell() || running || jobRunning || stillSaving;
  const openPrint = () => {
    if (printUnavailable) return;
    const shape = share.shapes.find((candidate) => candidate.id === focusId);
    if (!shape) return;
    const overlay = markLocked || (share.version[shape.id] === 'overlay' && overlayDrawn(finishOf(share, shape.id), facts));
    setPrint({ name: current.name, shape: shapeName(shape),
      make: (signal) => sharePrintJpeg(engine, current.id, share, shape, overlay, prefs.quality, signal) });
  };

  const saveDelivery = (
    <div className="v3-share-seg" role="radiogroup" aria-label={T.saveAsHeading} title={T.saveAsTip}>
      <button type="button" role="radio" aria-checked={prefs.into === 'files'} onClick={() => setPrefs({ into: 'files' })} data-testid="v3-share-into-files">{T.saveAsFiles}</button>
      <button type="button" role="radio" aria-checked={prefs.into === 'zip'} onClick={() => setPrefs({ into: 'zip' })} data-testid="v3-share-into-zip">{T.saveAsZip}</button>
    </div>
  );
  const saveQuality = (
    <CommitSlider label={T.quality} min={50} max={100} step={1} value={prefs.quality} format={percent} onCommit={(quality) => setPrefs({ quality })} disabled={running} />
  );
  const formatSaveControls = (
    // Grouped like Settings: Photos, Where, Format and quality, Size, Metadata; the rare "save both" behind Advanced.
    <div className="v3-share-save v3-share-save-sections" data-testid="v3-share-save-sections">
      <section className="v3-settings-section" aria-labelledby="v3-save-which">
      <h3 id="v3-save-which">{T.saveWhich}</h3>
      <div className="v3-share-seg" role="radiogroup" aria-label={T.saveWhich}>
        <button type="button" role="radio" aria-checked={which === 'this'} onClick={() => setWhich('this')}>{T.saveThisPhoto}</button>
        <button type="button" role="radio" aria-checked={which === 'all'} onClick={() => setWhich('all')}>{ready.length ? say('saveAllReady', { count: ready.length }) : T.saveNoPhotosReady}</button>
      </div>
      </section>
      <section className="v3-settings-section" aria-labelledby="v3-save-where">
      <h3 id="v3-save-where">{T.saveWhereHeading}</h3>
      {saveDelivery}
      </section>
      <section className="v3-settings-section" aria-labelledby="v3-save-format">
      <h3 id="v3-save-format">{T.saveFormatHeading}</h3>
      <div className="v3-share-seg" role="radiogroup" aria-label={T.fileTypeHeading}>
        <button type="button" role="radio" aria-checked={prefs.file === 'jpeg'} onClick={() => setPrefs({ file: 'jpeg' })}>{T.fileJpeg}</button>
        <button type="button" role="radio" aria-checked={prefs.file === 'tiff16'} onClick={() => setPrefs({ file: 'tiff16' })}>{T.fileTiff}</button>
      </div>
      {prefs.file === 'tiff16' && <p className="v3-muted v3-small">{T.saveTiffNote}</p>}
      {saveQuality}
      </section>
      <section className="v3-settings-section" aria-labelledby="v3-save-size">
      <h3 id="v3-save-size">{T.saveSizeHeading}</h3>
      <label className="v3-check" title={T.platformSizeTip}>
        <input type="checkbox" checked={prefs.platformSize} onChange={(event) => setPrefs({ platformSize: event.currentTarget.checked })} data-testid="v3-share-platform-size" />
        <span>{T.platformSize}</span>
      </label>
      </section>
      <section className="v3-settings-section" aria-labelledby="v3-save-metadata">
      <h3 id="v3-save-metadata">{T.saveMetadataHeading}</h3>
      <label className="v3-check">
        <input type="checkbox" checked={cameraDetailsFor(prefs, projectId)} onChange={(event) => setPrefs(cameraDetailsPatch(prefs, projectId, event.currentTarget.checked))} data-testid="v3-share-camera-details" aria-describedby="v3-share-camera-details-note" />
        <span>{T.shareCameraDetails}</span>
      </label>
      <p className="v3-muted v3-small" id="v3-share-camera-details-note">{T.shareCameraDetailsNote}</p>
      <label className="v3-check">
        <input type="checkbox" checked={prefs.editReceipt} onChange={(event) => setPrefs({ editReceipt: event.currentTarget.checked })} data-testid="v3-share-edit-receipt" aria-describedby="v3-share-edit-receipt-note" />
        <span>{T.shareEditReceipt}</span>
      </label>
      <p className="v3-muted v3-small" id="v3-share-edit-receipt-note">{T.shareEditReceiptNote}</p>
      </section>
      <p className="v3-muted v3-small" data-testid="v3-share-named-automatically">{T.namedAutomatically}</p>
      <details className="v3-share-save-advanced" data-testid="v3-share-save-advanced">
        <summary>{T.shareAdvanced}{prefs.overlayCopy ? ` · ${T.alsoOverlayCopy}` : ''}</summary>
        <label className="v3-check">
          <input type="checkbox" checked={prefs.overlayCopy} onChange={(event) => setPrefs({ overlayCopy: event.currentTarget.checked })} data-testid="v3-share-overlay-copy" />
          <span>{T.alsoOverlayCopy}</span>
        </label>
      </details>
    </div>
  );

  const footer = (
    <section className="v3-share-save" aria-label={T.saveHeading}>
      {mode !== 'formats' && <h3 className="v3-small-heading">{T.saveHeading}</h3>}
      {mode === 'formats' && (
        <details className="v3-settings-section v3-share-save-options" key={phone ? 'phone' : 'wide'} open={!phone} data-testid="v3-share-save-options" data-ready-count={ready.length}>
          <summary className="v3-small-heading">{T.saveOptionsHeading}</summary>
          {formatSaveControls}
        </details>
      )}
      {mode === 'formats' && <h3 className="v3-small-heading">{T.sendToHeading}</h3>}
      {mode === 'carousel' && saveDelivery}
      {mode === 'carousel' && saveQuality}
      {mode === 'formats' && savePhotos.length > 0 && fileCount === 0 && <p className="v3-muted v3-small">{T.saveNothing}</p>}
      {mode === 'formats' && againIds.length > 0 && !stillSaving && !running && (
        <button type="button" className="v3-button" onClick={() => saveFormats(againIds)} data-testid="v3-share-save-again"
          title={againIds.length === 1 ? T.saveAgainTipOne : say('saveAgainTip', { count: againIds.length })}>
          <Icon name="export" size={16} /> {T.saveAgain}
        </button>
      )}
      {mode === 'formats' && (
        <div className="v3-share-send-row">
          <button type="button" className="v3-button" onClick={openPrint} aria-disabled={printUnavailable || undefined}
            aria-describedby={printUnavailable ? 'v3-share-print-reason' : undefined} data-testid="v3-share-print">{T.printPhoto}…</button>
          {printUnavailable && <span className="v3-muted v3-small" id="v3-share-print-reason">{isMobileShell() ? T.printNotOnPhones : T.printBusyReason}</span>}
        </div>
      )}
      {/* Export › Send to a client for picks (Pro): shown only when the server offers it. */}
      {mode === 'formats' && <ClientPicks engine={engine} photos={picks} defaultName={T.clientDefaultName} projectId={projectId} />}
      {/* Share › Share this project on your Google Drive (Pro): shown only when the server's collaboration switch is on. */}
      {mode === 'formats' && <DriveShare engine={engine} photos={picks} projectId={projectId} projectTitle={projectTitle} />}
      {job && (mode === 'formats' || mode === 'carousel') && (
        <div className="v3-share-progress" role="status" data-testid="v3-share-progress">
          <progress className="v3-progress" max={Math.max(1, job.total)} value={job.done} aria-label={say('saveProgress', { done: job.done, total: job.total })} />
          <p>{!jobRunning && endWords?.jobId === job.id ? endWords.words : shareSaveProgressWords(job)}</p>
          {/* Read-only here: Stop and Pause live in Jobs, one labelled home. */}
          {openJobs && <button type="button" className="v3-button v3-small" onClick={openJobs} data-testid="v3-share-open-jobs">{T.shareOpenJobs}</button>}
          {!jobRunning && job.failed.length > 0 && (
            <div className="v3-share-failed">
              <h4><Icon name="warning" size={14} /> {T.saveFailedHeading}</h4>
              <ul className="v3-plain-list">{job.failed.map((f, i) => <li key={i}><strong>{f.name}</strong>: {known(f.message) ?? T.msgShareCouldNotDraw}</li>)}</ul>
            </div>
          )}
        </div>
      )}
      {(running || progress) && mode === 'collage' && (
        <div className="v3-share-progress" role="status" data-testid="v3-share-progress">
          {progress && <progress className="v3-progress" max={Math.max(1, progress.total)} value={progress.done} aria-label={say('saveProgress', { done: progress.done, total: progress.total })} />}
          <p>{running ? say('saveProgress', { done: progress?.done ?? 0, total: progress?.total ?? fileCount }) : progress ? say(progress.stopped ? 'saveStopped' : 'saveDone', { count: progress.saved }) : ''}
            {progress?.inJob ? ` ${say('saveInJobs', { count: progress.inJob })}` : ''}</p>
          {running && <button type="button" className="v3-button v3-small" onClick={() => stop.current?.abort()}>{T.exportStop}</button>}
          {progress?.inJob ? openJobs && <button type="button" className="v3-button v3-small" onClick={openJobs} data-testid="v3-share-open-jobs">{T.shareOpenJobs}</button> : null}
        </div>
      )}
      {progress && mode === 'collage' && progress.failed.length > 0 && (
        <div className="v3-share-failed">
          <h4><Icon name="warning" size={14} /> {T.saveFailedHeading}</h4>
          <ul className="v3-plain-list">{progress.failed.map((f, i) => <li key={i}><strong>{f.name}</strong>: {known(f.reason) ?? T.msgShareCouldNotDraw}</li>)}</ul>
        </div>
      )}
    </section>
  );

  const toggleFinishTarget = (shapeId: string) => {
    setScope('selected');
    if (!selectedForFinish.includes(shapeId)) setFocus(shapeId);
    setFinishSelection((prior) => {
      const old = prior.get(current.id) ?? [];
      const live = selectedFinishShapes(share, old, null);
      const next = live.includes(shapeId) ? live.filter((id) => id !== shapeId) : [...live, shapeId];
      const map = new Map(prior);
      if (next.length) map.set(current.id, next); else map.delete(current.id);
      return map;
    });
  };
  const copyFrom = (shapeId: string) => { setClip(copyOverlay(finishOf(share, shapeId))); tell('info', T.overlayCopied); };
  /** The panel and Ctrl/Cmd+V follow the same Apply to rules; the source copied from is always one format. */
  const pasteTo = (shapeId: string | null) => {
    if (!clip) { tell('info', T.pasteNothing); return; }
    const from = shapeId ?? finishShapeId;
    const target = scope === 'selected' && selectedForFinish.length && !selectedForFinish.includes(from) ? finishShapeId : from;
    change((d) => setVersion(applyFinish(d, current.id, target, scope, (f) => pasteOverlay(f, clip), allIds, selectedForFinish), current.id, target, 'overlay'));
    setFocus(target);
    tell('info', T.overlayPasted);
  };
  /** Words typed over the text: this photo only (typed words are this photo's), in Apply to's shapes. One Undo step. */
  const overtype = (shapeId: string, typed: string) => {
    const facts1 = facts;
    change((d) => applyFinish(d, current.id, shapeId, scope === 'all-photos' ? 'all-shapes' : scope, (f) => ({ ...f, overlay: overtypeRows(f.overlay, facts1, typed) }), allIds, selectedForFinish));
  };
  const typeOnPhoto = () => {
    change((d) => setVersion(changeShapeFinish(d, current.id, finishShapeId, (f) => ({ ...f, overlay: { ...f.overlay, on: true } })), current.id, finishShapeId, 'overlay'));
    setFocus(finishShapeId);
    setTyping((t) => ({ shapeId: finishShapeId, n: (t?.n ?? 0) + 1 }));
  };
  /** Line up the picked part (or the text) on the focused shape: one axis moves, the other stays. Follows Apply to. */
  const lineUp = (what: 'text' | 'mark', align: HAlign | VAlign) => {
    const shape = share.shapes.find((s) => s.id === finishShapeId) ?? null;
    const where = wheres.current.get(finishShapeId)?.[what] ?? null;
    const half = where?.half ?? { w: 0.15, h: 0.05 };
    const centre = where?.centre ?? { x: 0.5, y: 0.5 };
    change((d) => applyFinish(d, current.id, finishShapeId, scope, (f) => {
      const now = what === 'text' ? { at: f.overlay.at, free: f.overlay.free ?? null } : { at: f.watermark.at, free: f.watermark.free ?? null };
      const next = alignPlace(now, align, centre, half, safeAreaFor(shape));
      return what === 'text' ? { ...f, overlay: { ...f.overlay, ...next } } : { ...f, watermark: { ...f.watermark, ...next } };
    }, allIds, selectedForFinish));
  };

  const finishPanel = (
    <FinishPanel
      tab={tab} onTab={setTab} finish={finish} facts={facts} scope={scope} onScope={setScope}
      counts={{ selected: scopeCount(doc, current.id, 'selected', allIds, selectedForFinish, finishShapeId), shapes: share.shapes.length, photos: allIds.length }}
      onChange={(fn) => change((d) => applyFinish(d, current.id, finishShapeId, scope, fn, allIds, selectedForFinish))}
      onPreview={previewFinish}
      presets={prefs.presets} onPresets={(presets) => setPrefs({ presets })}
      library={prefs.marks} onLibrary={(marks) => setPrefs({ marks })}
      markLocked={markLocked}
      footer={footer}
      place={{
        own: share.place ?? '', auto: placeLine(current),
        onChange: (text) => change((d) => setSharePlace(d, current.id, text)),
      }}
      snap={prefs.snap} onSnap={(snap) => setPrefs({ snap })}
      canPaste={!!clip} onCopy={() => copyFrom(finishShapeId)} onPaste={() => pasteTo(null)}
      onTypeOnPhoto={typeOnPhoto}
      onLineUp={lineUp}
    />
  );

  const stepper = (
    <div className="v3-share-stepper">
      <button type="button" className="v3-icon-button" aria-label={T.sharePrevPhoto} title={T.sharePrevPhoto} disabled={index === 0} onClick={() => go(-1)}><Icon name="left" /></button>
      <span data-testid="v3-share-photo-of">{say('sharePhotoOf', { index: index + 1, total: picks.length })}</span>
      <button type="button" className="v3-icon-button" aria-label={T.shareNextPhoto} title={T.shareNextPhoto} disabled={index >= picks.length - 1} onClick={() => go(1)}><Icon name="right" /></button>
      <strong className="v3-share-photo-name">{current.name}</strong>
    </div>
  );

  const modes = (
    <div className="v3-share-modes" role="tablist" aria-label={T.shareModes}>
      {(['formats', 'carousel', 'collage', 'video'] as const).map((m) => {
        const word = m === 'formats' ? T.shareModeFormats : m === 'carousel' ? T.shareModeCarousel : m === 'collage' ? T.shareModeCollage : T.shareModeVideo;
        return <button key={m} type="button" role="tab" aria-selected={mode === m} title={word} onClick={() => setMode(m)} data-testid={`v3-share-mode-${m}`}>{word}</button>;
      })}
    </div>
  );

  let stage;
  let panel;
  let title: string;
  if (mode === 'formats') {
    title = T.finishTitle;
    panel = finishPanel;
    stage = (
      <FormatsCanvas
        boardPhotoId={current.id}
        share={previewShare ?? share} base={base} layouts={layouts} source={source} facts={facts} colour={colour} marks={marks} focus={focusId} phone={phone} platformSize={prefs.platformSize}
        onFocus={setFocus}
        editingTargets={selectedForFinish} onToggleEditingTarget={toggleFinishTarget}
        onOverride={(shapeId, override) => change((d) => setOverride(d, current.id, shapeId, override))}
        onTick={(shapeId, on) => change((d) => setSelected(d, current.id, shapeId, on))}
        onVersion={(shapeId, version) => { setFocus(shapeId); change((d) => setVersion(d, current.id, shapeId, version)); }}
        onRemove={(shapeId) => {
          change((d) => removeShape(d, current.id, shapeId));
          if (focus === shapeId) setFocus('frame');
          setFinishSelection((prior) => {
            const chosen = prior.get(current.id);
            if (!chosen?.includes(shapeId)) return prior;
            const map = new Map(prior);
            const kept = chosen.filter((id) => id !== shapeId);
            if (kept.length) map.set(current.id, kept); else map.delete(current.id);
            return map;
          });
        }}
        onAdd={() => setAdding(true)}
        onDuplicate={(shapeId) => {
          const copy = duplicateShape(storedDoc, current.id, shapeId);
          if (!copy) return;
          change(() => copy.doc);
          setFocus(copy.shapeId);
        }}
        onPlace={(shapeId, what, place) => { setFocus(shapeId); change((d) => applyFinish(d, current.id, shapeId, scope, (f) => (what === 'text'
          ? { ...f, overlay: { ...f.overlay, at: place.at, free: place.free } }
          : { ...f, watermark: { ...f.watermark, at: place.at, free: place.free } }), allIds, selectedForFinish)); }}
        snap={prefs.snap}
        onCopy={copyFrom}
        onPaste={(shapeId) => pasteTo(shapeId)}
        onOvertype={overtype}
        typing={typing}
        onWhere={(shapeId, where) => { wheres.current.set(shapeId, where); }}
        extra={video.onFormats ? <VideoCard settings={video} onOpen={() => setMode('video')} compact={phone} /> : null}
      />
    );
  } else if (mode === 'carousel') {
    title = T.shareModeCarousel;
    panel = <CarouselPanelControls settings={carousel} onSettings={setCarousel} picks={picks} footer={footer} mark={shareMark} />;
    stage = <CarouselView settings={carousel} onSettings={setCarousel} current={current} picks={picks} phone={phone} mark={shareMark} />;
  } else if (mode === 'video') {
    title = T.videoTitle;
    panel = <VideoPanelControls settings={video} onSettings={setVideo} onReset={resetVideo} preview={videoPreview} photo={current} phone={phone} support={support} mark={shareMark} />;
    stage = <VideoView settings={video} onSettings={setVideo} preview={videoPreview} rows={videoRows} phone={phone} reducedMotion={reducedMotion} mark={shareMark} />;
  } else {
    title = T.shareModeCollage;
    panel = collage ? <CollagePanelControls state={collage} onState={setCollage} picks={picks} footer={footer} mark={shareMark} /> : null;
    stage = collage ? <CollageView state={collage} onState={setCollage} picks={picks} phone={phone} mark={shareMark} /> : null;
  }

  return (
    <div className="v3-share" data-mode={mode}>
      <PlaceTitle><span className="v3-share-title">{current.name} · {say('sharePhotoOf', { index: index + 1, total: picks.length })}</span></PlaceTitle>
      <PlacePrimary>
        <button type="button" className="v3-primary" disabled={!canSave} aria-busy={saveBlocked || undefined}
          aria-describedby={carouselTurned ? 'v3-carousel-save-unavailable' : undefined} onClick={save} data-testid="v3-share-save" title={mode === 'video' ? T.videoSaveTip : primaryLabel}>
          <Icon name="export" /><span>{primaryLabel}</span>
        </button>
      </PlacePrimary>
      <div className="v3-share-head">
        {modes}{mode !== 'collage' && !(mode === 'video' && picturesFor(video.style) === 'picks') && stepper}
        {carouselTurned && <span className="v3-small" role="status" id="v3-carousel-save-unavailable" data-testid="v3-carousel-save-unavailable">{T.msgShareTurned}</span>}
      </div>
      <DockLayout panelId={`share-${mode}`} title={title} panel={panel} className="v3-share-dock">
        <div className="v3-share-stage">{stage}</div>
      </DockLayout>
      {cloudSave.sheet}
      {print && <PrintPhoto {...print} onClose={() => setPrint(null)} />}
      <AddShapeSheet base={base} open={adding} onClose={() => setAdding(false)} onAdd={(preset, aspect, every) => {
        const name = preset === 'custom' ? say('presetCustom', { ratio: String(aspect) }) : shapeName({ id: preset, preset });
        if (preset !== 'custom' && share.shapes.some((s) => s.preset === preset) && !every) { tell('info', say('shareAlreadyThere', { name })); return; }
        change((d) => addShape(d, current.id, preset, aspect, every, allIds));
        setAdding(false);
        tell('done', say('shareAdded', { name }));
      }} />
    </div>
  );
}

/** "+ Add a shape": social platforms most used first (with their logos), general shapes, prints (A0–A7 and inches, each
 * saying in words how sharp it prints from this photo), and a custom ratio, for this photo or all photos. */
function AddShapeSheet({ open, onClose, onAdd, base }: { open: boolean; onClose: () => void; onAdd: (preset: SharePresetId, aspect: number | undefined, every: boolean) => void; base: PhotoBase }) {
  const [every, setEvery] = useState(false);
  const [ratio, setRatio] = useState('');
  const [bad, setBad] = useState(false);
  const button = (p: SharePreset, label: string, note?: string) => {
    const pixels = p.platform ? platformPixels(p.id) : null;
    const detail = note ?? (pixels ? say('shapePixels', { width: num(pixels.width), height: num(pixels.height) }) : null);
    const aspect = p.aspect ?? 1.5;
    const height = Math.min(16, 28 / aspect);
    return (
      <button key={p.id} type="button" className="v3-button v3-share-preset" onClick={() => onAdd(p.id, undefined, every)} data-testid={`v3-share-preset-${p.id}`}>
        <span className="v3-share-preset-shape" aria-hidden="true" style={{ width: height * aspect, height }} />
        <span className="v3-format-picker-name">{label}</span>
        {detail && <span className="v3-muted v3-small v3-format-picker-detail">{detail}</span>}
      </button>
    );
  };
  return (
    <Sheet open={open} title={T.shareAddShape} onClose={onClose} testId="v3-share-add-sheet" wide>
      <div className="v3-format-picker">
        <div className="v3-share-seg" role="radiogroup" aria-label={T.shareAddFor}>
          <button type="button" role="radio" aria-checked={!every} onClick={() => setEvery(false)}>{T.shareForThisPhoto}</button>
          <button type="button" role="radio" aria-checked={every} onClick={() => setEvery(true)}>{T.shareAllPhotos}</button>
        </div>
        <h3 className="v3-small-heading">{T.sizesHeading}</h3>
        <SocialPresetPicker presetButton={button} />
        <h3 className="v3-small-heading">{T.shareGroupOther}</h3>
        <div className="v3-share-presets">{SHARE_PRESETS.filter((p) => p.group === 'other').map((p) => button(p, shapeName({ id: p.id, preset: p.id })))}</div>
        <h3 className="v3-small-heading">{T.shareGroupPrint}</h3>
        <p className="v3-muted v3-small">{T.printNeverUpsized}</p>
        <div className="v3-share-presets v3-share-prints" data-testid="v3-share-prints">
          {SHARE_PRESETS.filter((p) => p.group === 'print').map((p) => {
            const plan = planShape({ id: p.id, preset: p.id }, base.width, base.height, base.subject);
            const print = plan?.print;
            const note = print ? say(print.quality === 'sharp' ? 'printSharp' : print.quality === 'good' ? 'printGood' : 'printSoft', { ppi: print.ppi }) : undefined;
            return button(p, printSizeName(p.id) ?? shapeName({ id: p.id, preset: p.id }), note);
          })}
        </div>
        <h3 className="v3-small-heading">{T.shareCustom}</h3>
        <form className="v3-row" onSubmit={(event) => {
          event.preventDefault();
          const value = parseRatio(ratio);
          if (value === null) { setBad(true); return; }
          setBad(false);
          setRatio('');
          onAdd('custom', value, every);
        }}>
          <input className="v3-share-input" value={ratio} onChange={(event) => setRatio(event.currentTarget.value)} aria-label={T.shareCustomRatio} placeholder={T.shareCustomRatio} aria-invalid={bad} />
          <button type="submit" className="v3-button">{T.shareCustomAdd}</button>
        </form>
        {bad && <p role="alert">{T.shareCustomBad}</p>}
      </div>
    </Sheet>
  );
}
