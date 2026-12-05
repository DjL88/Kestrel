/**
 * The InFlight V3 engine: everything behind `V3Engine` (src/v3/contract.ts). Files in, measured by a pool of module
 * workers (classical maths, no model), grouped and tiered, picked with variety, developed one at a time from the RAW
 * sensor data at 16 bits, edited automatically in the edit worker, reviewed with Undo, and exported as downloads.
 *
 * Originals are only read. At most one full-size 16-bit picture exists at a time: every develop (edit, export or the
 * 100% detail stage) runs under one lock, and the developed buffer is handed straight to an edit worker, which lets it go
 * after shrinking (the detail stage holds the lock until the person leaves 100%).
 *
 * Two edit-worker lanes (scheduler.ts): the foreground lane serves the photo on screen (exact renders as ImageBitmaps,
 * proxies, 100% tiles, editNow); the background lane analyses the pick queue and exports, handing each analysed working
 * copy to the foreground lane so nothing is developed twice. Background work waits while a slider is held.
 *
 * Long work is an engine-owned job in the snapshot (jobs.ts): import receipts, editing your best, exports. Jobs keep
 * going when the person leaves a place.
 */
import type {
  V3AutoPart, V3AutoResult, V3Box, V3CloudTally, V3Decision, V3DetailProgress, V3DetailTile, V3DetailTilesOptions, V3JobStep, V3WaitingFor, V3EditState, V3Engine, V3Exif, V3ExportEdit, V3ExportedFile, V3ExportProgress, V3ExportRequest, V3TaskRequest,
  V3FocusCrop, V3Job, V3Kind, V3LinkedFile, V3Made, V3MergeSource, V3Photo, V3PickRequest, V3PickSummary, V3PixelRect, V3Point, V3Proxy, V3Snapshot,
} from '../contract';
import type { V3Place } from '../contract';
import { EDITING_ALL_JOB } from '../contract';
import { BACKUP_PHOTO_LIMIT, fingerprint, loadBackupSeed, makeBackup, matchBackup, restoredMatchKey, restoredPhotoKey, restoredProjectId, type BackupPhoto } from './projectBackup';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import type { Mask } from '../../core/maskTypes';
import type { HealSpot } from '../../core/heal';
import type { PhotoFraming } from '../../core/photoFraming';
import { burstExtras, groupShoot, type GroupInput, type GroupPlace, type SubjectSeen } from '../../core/cullGrouping';
import { frontLoad } from '../../core/cullAhead';
import { currentShootGenre, genreRankScore } from '../../core/shootGenre';
import { bestScoreCut, choosePicks, suggestedPickCount, tierFor, type PickItem } from '../../core/shootPicks';
import { pairCaptures, pairPartners } from '../../core/capturePairs';
import { extractMidRawPreview, extractRawPreview, extractSmallRawPreview, extractThumbRawPreview } from '../../core/nefPreview';
import { EXIF_HEAD_BYTES } from '../../providers/rangeBlob';
import { loadStoredLuts } from '../../providers/lutStore';
import { lutById } from '../../core/cubeLut';
import { rangedMeasureInputs } from './rangedMeasure';
import { asShotWhiteInBrowser, closeRegionDevelop, developRegionInBrowser, openRegionDevelop, RawDevelopTimedOut, setRawDevelopWorkers } from '../../providers/rawWasm';
import { areaSafe, regionFor, regionSafe } from './regionDetail';
import { createDevelopService, pipelineDevelops, type RecoverySeed } from './developService';
import { laneBudget } from '../../core/v3LaneBudget';
import { developRawFor, rgb16Size, type HalfDeveloped, type PixelSize } from './rawSource';
import { isHalfDeveloped, takeDevelopedAhead } from './developAhead';
import { parseRgb16 } from '../../core/master16';
import { autoWantsRecovery, pulledForRecovery, pureWhiteShare, recoveryEvOf, RECOVERY_ANY_WHITE, withRecovery } from '../../core/highlightRecovery';
import { prewarmLimit, prewarmOrder } from '../../core/prewarmPlan';
import { batteryNow, isPhoneOrTablet, onPrewarmChange, readPrewarmEnabled } from '../../providers/prewarmSettings';
import { decodeHeifForDisplay } from '../../providers/heifDecode';
import { fetchServiceAbout, inLanes, processOnService, type ServiceError } from '../../providers/processingRunner';
import { serviceLanes } from '../../core/processingTarget';
import { createAboutCache, hybridLedger, withHybridHalfDevelop } from '../../providers/hybridPipeline';
import { failureReason, sharedConnectivity } from '../../providers/connectivity';
import { readProcessingSettings } from '../../providers/processingSettings';
import { nativeMachine } from '../../providers/nativeResourceSample';
import { canNestWorkers, hasNativeRaw } from '../../providers/desktopShell';
import {
  autoPartsIn, boxInFrame, developTimeoutMs, choiceRating, clamp, countsOf, detectKind, editOrder, isWholeFrame, kindFromName, mergeManual, originalLook, patchKey,
  patchRecipe, photoKey, recipeWithParts, sanitiseFraming, switchParts, UndoHistory, type EditStep, type PersistedPhoto,
  autoSubjectGridOf, usesAutoSubject, withAutoSubjectGrid,
} from './helpers';
import { openPhotoStore, type PhotoSaveState } from './persistence';
import { entryFits, fingerprintOf, FINGERPRINT_BYTES, MEASURE_VERSION, openMeasureCache } from './measureCache';
import { placeFor } from './placeNames';
import { withPlaceXmp } from './placeXmp';
import { engineSaveKey, startSavingFiles, stoppingOnDecline, type SavingFiles } from '../../providers/v3Save';
import { DOWNLOAD_GAP_MS, exportFormatsOf, pause } from './export';
import { withCameraDetails } from './cameraDetails';
import { createHeavyLock, HEAVY, type HeavyClass, type HeavyRank } from './heavyLock';
import { formatFileName, holdFor, refinedSubject } from './formats';
import { foundFrom, sameFound, subjectSeenFrom } from './found';
import { cleanParts, mergeManual as mergeManualParts, mergeOff as mergeOffParts, recipeWithManual, type EditPart } from './editParts';
import { cleanSubjectName, modelSubjectName, resolveSubjectName, sameSubjectName } from '../../core/subjectName';
import { sanitiseCollections, sanitiseKeywords } from '../../core/keywordsCollections';
import { isSubjectKind, type SubjectKind } from '../../core/subjectKinds';
import { stubRunners } from './modelStubs';
import type {
  EditHelperPorts, EditHostMessage, EditJob, EditReply, EditSource, MeasureJob, MeasureReply, NativeStageAnswer, NativeStageAsk, ScreenJob, ScreenReply,
  ThreadsJob, LutMessage,
} from './protocol';
import { editStageRust, rustStageEnabled } from '../../providers/editStage';
import { WORKING_COPY_MADE } from './protocol';
import { foregroundReserve, PIPELINE_BESIDE_PREVIEW } from '../../core/workPriority';
import { backgroundMayStart, dragAt, exportLaneFor, DRAG_PAUSE_MS, idleDrag, prefetchOrder, yieldToDetail, yieldToFocus, type JobClass, type Lane } from './scheduler';
import { editReceipt, endJob, importReceipt, isFinished, newJob, trimJobs } from './jobs';
import { proxyEdge } from './proxy';
import { planFocusCrop, FOCUS_CROP_SIZE } from './focusCrop';
import { ScreenPreviewCache } from './screenPreviewCache';
import { createPhotoPipeline, type PhotoRole, type PipelinePicture } from './pipeline';
import { openPipelineCache } from './pipelineCache';
import { createPipelineRunners } from './pipelineRunners';
import { createCloudAnalyser } from '../../providers/cloudAnalyse';
import { planPool } from './pipelineScheduler';
import {
  coreBudget, developPoolSize, MAX_TONE_HELPERS, measureWorkers, PAGE_PEAK_PER_EXTRA_DEVELOP, pipelineWorkers, sameBudget, toneHelpersFor, type CoreActivity, type CoreBudget, type DevelopPool,
} from '../../core/v3LaneBudget';

const HEAD_BYTES = 64;
/** Linked originals whose first bytes are read at once, ahead of the intake (desktop app; see headAhead). */
const HEAD_AHEAD = 8;
/** How often the desktop app measures available memory again while work runs (the develop pool follows it). */
const MEMORY_RESAMPLE_MS = 3_000;
/** Admitting chosen files: at least this many per slice, then until the slice has taken this long (see addFiles). */
const ADMIT_MIN_FILES = 16;
const ADMIT_SLICE_MS = 8;
const REGROUP_DELAY_MS = 300;
/** A short pause after a change before the exact render is asked for: a newer change in it replaces the render. */
export const RENDER_DELAY_MS = 30;
/** A re-develop for a changed recovery waits this long after the last step, so a slider drag develops once (highlightRecovery.ts). */
export const REDEVELOP_DELAY_MS = 600;
/** How long a background pick must stay on screen before its JPEG is upgraded: photos passed through get no render. */
export const UPGRADE_SETTLE_MS = 400;
const MEASURE_TIMEOUT_MS = 60_000;
/** A bridge read can stall before the worker gets a message. Bound that wait too. */
async function withinMeasureTime<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('problemMeasureTimedOut')), MEASURE_TIMEOUT_MS);
      abort = () => reject(new Error('Import stopped'));
      if (signal?.aborted) abort();
      else signal?.addEventListener('abort', abort, { once: true });
    })]);
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
  }
}

/** Staging the full-size picture for 100% detail (editStageRgb16: lens, heal, own denoise) after its develop. */
const STAGE_TIMEOUT_MS = 240_000;
const ANALYSE_TIMEOUT_MS = 180_000;
const RENDER_TIMEOUT_MS = 120_000;
const EXPORT_TIMEOUT_MS = 600_000;
/** How long an edit waits for the pipeline's subject outline of its photo before using the classical subject. */
const OUTLINE_WAIT_MS = 4_000;
/**
 * How long an edit waits for the pipeline to start its half develop of the photo before developing it itself
 * (developAhead.ts). The decoder runs one file at a time, so a develop about to start is worth a short wait.
 */
const DEVELOP_AHEAD_START_WAIT_MS = 1_500;

/** A picked File, or (desktop app) an original linked by its path and read only when needed. */
type Source = File | V3LinkedFile;
const isLinked = (source: Source): source is V3LinkedFile =>
  typeof (source as Partial<V3LinkedFile>).path === 'string' && typeof (source as Partial<V3LinkedFile>).read === 'function';

/** The folder a photo came from, for pairing a RAW with its camera JPEG: its path's folder, or the picked folder's part. */
function folderOf(source: Source): string {
  const where = isLinked(source) ? source.path.replace(/\\/g, '/') : (source as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
  return where.includes('/') ? where.slice(0, where.lastIndexOf('/')) : '';
}

interface Rec {
  importId?: string;
  importStop?: AbortController;
  id: string;
  file: Source;
  key: string;
  storageKey?: string;
  order: number;
  kind: V3Kind;
  photo: V3Photo;
  history: UndoHistory<EditStep> | null;
  /** Strength of the automatic edit behind the current recipe. */
  strength: number;
  /** A recipe from an earlier session, shown until the photo is edited here, and its hand changes. */
  restoredRecipe: PhotoEdit | null;
  restoredManual: Partial<PhotoEdit> | undefined;
  restoredOff: V3AutoPart[] | undefined;
  restoredFraming: PhotoFraming | null;
  /** The exact picture of the current recipe (foreground lane), and the step time it answers, for the speed marks. */
  exact: ImageBitmap | null;
  exactSeq: number;
  stepAt: number;
  /** Auto was asked for on this photo by hand (the Auto button): it opens with the automatic look even on the hand route. */
  autoAsked: boolean;
  /**
   * How this pick is prepared, decided once per photo and remembered with it: true = by hand (opened as shot, Auto one
   * button), false = with Auto. null = not decided yet: the remembered Choose setting decides when it is first prepared.
   */
  byHand: boolean | null;
  /** Asked for by editNow or on screen: analysed in the foreground lane, ahead of the drag pause. */
  urgent: boolean;
  /** An export (or a Share save) needs this photo edited: it goes ahead of the edit queue and past its pauses. */
  exportWanted?: boolean;
  /** A picked photo whose recipe came back from an earlier session: it is edited again once it has been measured. */
  editRestored: boolean;
  /** A RAW with no preview inside has been developed from its sensor data for measuring (tried once). */
  sensorMeasureTried: boolean;
  /** The developed original's size once a develop has said it (the half develop gives it too): an edit of a small sensor then skips the half develop. */
  fullPixels: PixelSize | null;
  /** The half develop's frame settings, for the 100% view's region develop (regionDetail.ts); absent until a half develop. */
  frameSettings?: ArrayBuffer | null;
  /** The region develop failed for this photo once: its 100% view develops the whole picture from then on. */
  regionRefused?: boolean;
  /** A hash of the file's first bytes (measureCache.ts), so kept measures are only ever given back to this very file. */
  fingerprint?: string | null;
  touched: { decision: boolean; rating: boolean; picked: boolean; edit: boolean; name?: boolean; tags?: boolean };
  /** The subject name the person gave (sure, theirs; a model run never changes it), or null for none. */
  personName?: string | null;
  renderTimer: ReturnType<typeof setTimeout> | null;
  renderSeq: number;
  /** A second version ("Copy 2"): the original's record it shares its file with, and its number. Null for an original. */
  copyOf: Rec | null;
  copyNumber: number;
  /** Copies remembered from an earlier session, made once this original has been measured. */
  /** Saved copies of an original still to come back. Their numbers are reserved from the start; `loading` until read. */
  pendingCopies: { n: number; saved: PersistedPhoto | null; loading?: boolean }[];
  /**
   * A SAM 2.1 subject that arrived after this photo was analysed with the classical one (see lateOutline): both automatic
   * results, so Undo and Redo show the subject each step uses, and whether "Use it" is on offer.
   */
  subjects?: { classical: V3AutoResult; outline: V3AutoResult; classicalMask: string | null; outlineMask: string | null; offered: boolean };
  /** The late outline has been asked for (once per analysis). */
  outlineAsked?: boolean;
  /** Came back from an earlier session already prepared (its Auto result was kept): the pipeline develops nothing ahead. */
  cameBackReady?: boolean;
  /** The RAW's as-shot white (`asShotWhite`), asked for once per file. */
  asShot?: Promise<{ kelvin: number; duv: number } | null>;
  /** The recovery develop the worker's working copy was made with (highlightRecovery.ts); undefined = the default develop. */
  developedEv?: number;
  /** The decoder's recovery offset for this RAW: undefined = not asked yet, null = nothing to bring back or cannot say. */
  recoveryOffset?: number | null;
  /** Auto's suggestion to bring the highlights back (the offset), once measured: kept across re-analyses. */
  recoverySuggested?: number;
  /** A re-develop for a changed recovery is waiting (debounced), and when it was asked for (for 'v3:highlights-back'). */
  redevelopTimer?: ReturnType<typeof setTimeout> | null;
  recoveryAskedAt?: number;
}

const emptyEdit = (): V3EditState => ({
  status: 'none', progress: 0, auto: null, recipe: null, strength: 1, beforeUrl: null, afterUrl: null, maskUrl: null,
  fromSensor: false, pixels: null, message: null, renderState: 'preview', exactAt: null, exactSeq: 0, autoParts: [], framing: null,
});

/** Close a bitmap we no longer show (fails soft where ImageBitmap is not real, e.g. in tests). */
const closeBitmap = (bitmap: ImageBitmap | null | undefined) => { try { bitmap?.close(); } catch { /* nothing to free */ } };
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * A user-timing mark for the large-import benchmark (tests/v3-scale.spec.ts with scripts/v3/scale-fixtures.mjs). Marks are
 * cheap, stay in this page and are read by nothing else; a browser without user timing simply has none.
 */
function mark(name: string, detail?: unknown): void {
  try {
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') performance.mark(name, detail === undefined ? undefined : { detail });
  } catch { /* user timing is optional */ }
}

/** A user-timing measure from `start` (performance.now()) to now, with its real duration (the pixel readout, W01). */
function measureSince(name: string, start: number, detail?: unknown): void {
  try {
    if (typeof performance !== 'undefined' && typeof performance.measure === 'function') performance.measure(name, { start, end: now(), detail });
  } catch { /* user timing is optional */ }
}

/** An i18n key carried by an error, or the fallback. */
function keyOf(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return /^(msg|problem)[A-Z][A-Za-z0-9]*$/.test(message) ? message : fallback;
}

export function createV3Engine(): V3Engine {
  const recs: Rec[] = [];
  // Membership is per shoot. Keep records, links and edits intact, but do not expose removed photos as active work.
  let removedPhotoKeys = new Set<string>();
  const included = (rec: Rec) => !removedPhotoKeys.has((rec.copyOf ?? rec).key);
  const activeRecords = () => removedPhotoKeys.size ? recs.filter(included) : recs;
  const byId = new Map<string, Rec>();
  const keys = new Map<string, Rec>();
  const listeners = new Set<() => void>();
  let saveState: PhotoSaveState | undefined;
  const store = openPhotoStore((state) => { saveState = state; changed(); });
  const measureCache = openMeasureCache();
  // Native (every core) in the desktop app, WebAssembly in the browser (developService.ts).
  const develop = createDevelopService();
  const canDevelopRaw = develop.canDevelop();
  // Informational only: what could run side by side here. One develop still runs at a time under the lock.
  mark('v3:lane-budget', { route: develop.route(), ...laneBudget({ platform: develop.route() === 'native' ? 'desktop' : 'browser', cores: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : null }) });
  /** Unknown (null) until a HEIC has been decoded or has failed to decode. */
  let canDecodeHeic: boolean | null = null;
  let lastPick: V3PickSummary | null = null;
  let nextId = 0;
  let nextOrder = 0;
  let disposed = false;

  // ---------------------------------------------------------------- snapshot and notifications

  let current: V3Snapshot | null = null;
  let notifyScheduled = false;
  let notifyTimer: ReturnType<typeof setTimeout> | null = null;
  let notifyFrame: number | null = null;

  const fire = () => {
    if (!notifyScheduled) return;
    notifyScheduled = false;
    if (notifyTimer) { clearTimeout(notifyTimer); notifyTimer = null; }
    if (notifyFrame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(notifyFrame);
    notifyFrame = null;
    for (const listener of [...listeners]) {
      try { listener(); } catch { /* a listener's own error must not stop the others */ }
    }
  };

  /** Something changed: the next snapshot() is a new object, and listeners hear once per animation frame. */
  const changed = () => {
    current = null;
    if (notifyScheduled || disposed) return;
    notifyScheduled = true;
    if (typeof requestAnimationFrame === 'function') notifyFrame = requestAnimationFrame(fire);
    // A hidden tab runs no animation frames: a slower timer makes sure listeners still hear.
    notifyTimer = setTimeout(fire, 250);
  };

  const snapshot = (): V3Snapshot => {
    if (current) return current;
    const photos = activeRecords().map((rec) => rec.photo);
    const counts = countsOf(photos);
    current = {
      photos, counts, ...(photos.length !== recs.length ? { removedLoaded: recs.length - photos.length } : {}), ...(saveState ? { saveState } : {}), importing: counts.arriving > 0 || admitting() > 0, lastPick, canDevelopRaw, canDecodeHeic,
      jobs: refreshJobs(), detailProgress: detailNow(), editingPaused: editPaused,
      ...(prewarmProgress() ? { prewarm: prewarmProgress()! } : {}),
    };
    return current;
  };

  // ---------------------------------------------------------------- jobs (jobs.ts)

  /** Edit states a photo ends in: it counts as done for "Editing your best". */
  const SETTLED_EDIT = new Set<V3Photo['edit']['status']>(['ready', 'left-as-shot', 'failed']);

  const jobs = new Map<string, V3Job>();
  /** What each derived job follows: an import's photos, or the photos "editing your best" was asked to edit. */
  const jobPhotos = new Map<string, { ids: string[]; admitted: boolean; onStopped?: (keys: ReadonlySet<string>) => void }>();
  let nextJobId = 0;
  let editJobId: string | null = null;
  let editPaused = false;
  const exportStops = new Map<string, AbortController>();

  const putJob = (job: V3Job) => { jobs.set(job.id, job); changed(); };

  /** Import and editing jobs are worked out from their photos; finished ones are kept as they ended. */
  const refreshJobs = (): V3Job[] => {
    const at = Date.now();
    for (const [id, job] of jobs) {
      if (isFinished(job)) continue;
      const follow = jobPhotos.get(id);
      if (!follow) continue;
      const photos = follow.ids.map((pid) => byId.get(pid)?.photo).filter((p): p is V3Photo => !!p);
      let next: V3Job;
      if (job.kind === 'import') {
        next = importReceipt({ ...job, total: follow.admitted ? follow.ids.length : job.total }, photos, at);
        if (!follow.admitted) next = { ...next, status: job.status, endedAt: null };
        if (isFinished(next)) delete follow.onStopped; // the saved receipt no longer needs the original selection
      } else {
        // A photo taken out of the picks before it was edited is no longer part of the job (it would never finish).
        const kept = photos.filter((p) => SETTLED_EDIT.has(p.edit.status) || (p.picked && included(byId.get(p.id)!)));
        if (kept.length !== photos.length) follow.ids = kept.map((p) => p.id);
        next = editReceipt({ ...job, status: 'running', total: follow.ids.length }, kept, at);
        if (next.status === 'running' && editPaused) next = { ...next, status: 'paused' };
        // Said, not hidden: editing your best waits while the person looks closely at a photo, or behind an export.
        if (next.status === 'running') {
          const doing = next.currentId ? byId.get(next.currentId)?.photo.edit.status : undefined;
          const waitingFor: V3WaitingFor | null = next.currentId ? null : detailLooked() ? 'detail' : exportsActive > 0 ? 'export' : null;
          const step: V3JobStep | null = waitingFor ? 'waiting' : doing === 'developing' ? 'developing' : doing === 'editing' ? 'editing' : null;
          next = { ...next, step, waitingFor };
        }
      }
      jobs.set(id, next);
      if (isFinished(next) && editJobId === id) editJobId = null;
    }
    const kept = trimJobs([...jobs.values()]);
    if (kept.length !== jobs.size) {
      const keep = new Set(kept.map((job) => job.id));
      for (const id of [...jobs.keys()]) if (!keep.has(id)) { jobs.delete(id); jobPhotos.delete(id); }
    }
    return kept;
  };

  // ---------------------------------------------------------------- 100% detail (detailTile.ts): see openDetail

  /** Photos still arriving (not yet measured or found unreadable), for the benchmark's marks. */
  let arrivingCount = 0;
  /** Photos whose measures came back from an earlier session (measureCache.ts) instead of being measured again. */
  let keptMeasures = 0;
  let firstMeasuredMarked = false;

  /** The subject name shown: the person's own when given (a model run never overwrites it), else the species suggestion. */
  const subjectNameOf = (rec: Rec, found: V3Photo['found'] = rec.photo.found) => {
    const kind: SubjectKind | null = isSubjectKind(found?.kind) ? found!.kind as SubjectKind : null;
    return resolveSubjectName(rec.personName ?? null, modelSubjectName(found?.species ?? null, kind));
  };

  const setPhoto = (rec: Rec, patch: Partial<V3Photo>) => {
    const was = rec.photo.stage;
    rec.photo = { ...rec.photo, ...patch };
    if ('found' in patch) {
      const name = subjectNameOf(rec);
      if (!sameSubjectName(name, rec.photo.subjectName)) rec.photo = { ...rec.photo, subjectName: name };
    }
    if ('stage' in patch || 'picked' in patch || 'tier' in patch || 'thumbUrl' in patch || 'decision' in patch) syncPipeline(rec);
    if (was === 'arriving' && rec.photo.stage !== 'arriving') {
      arrivingCount = Math.max(0, arrivingCount - 1);
      if (rec.photo.stage === 'measured' && !firstMeasuredMarked) { firstMeasuredMarked = true; mark('v3:measured-first'); }
      if (arrivingCount === 0 && admitting() === 0) mark('v3:measured-all', { total: recs.length, kept: keptMeasures });
    }
    changed();
  };

  // ---------------------------------------------------------------- the background pipeline (pipeline.ts)

  /**
   * Runs ahead of the person on every measured photo: subject boxes fused with the AF point, labels, species for the
   * best and picks, a mask, the half-size develop. Every model goes through the licence gate (pipelineRunners.ts);
   * with every model off it gives the classical answers. Readiness is in each photo's `ready`.
   */
  const pipelineCache = openPipelineCache();
  const device = {
    cores: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined,
    deviceMemoryGB: typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined,
    mobile: typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent ?? ''),
  };
  /**
   * How the cores are shared now (src/core/v3LaneBudget.ts): the one source of the measure workers, the pipeline's tasks at
   * once and each edit lane's tone helpers. Worked out again at job boundaries by `syncLanes`.
   */
  let budget: CoreBudget = coreBudget({ ...device, activity: { importing: false, editing: false, exporting: false } });
  let pipelineSize = pipelineWorkers(budget, 0);
  let freeMemoryMB: number | undefined;
  const poolPlan = () => planPool({ cores: device.cores, deviceMemoryGB: device.deviceMemoryGB, freeMemoryMB, workers: pipelineSize });
  // Opt-in hybrid pipeline: the half-size develop of picks may run on the processing service when Settings › Cloud
  // processing › Edit previews is on and it is estimated faster; on any failure it runs here (providers/hybridPipeline.ts).
  const serviceAbout = createAboutCache(() => readProcessingSettings().endpoint, (at) => fetchServiceAbout(at));
  // Desktop (native develop): the pipeline never runs a WebAssembly half develop that no edit would use (pipelineDevelops).
  // Its develop stage runs only for pre-warm: the likely picks get the native half develop the edit opens anyway, at the
  // lowest urgency, and the edit takes it (developedAhead); every other photo's develop stage is skipped at once.
  const nativePrewarmDevelop = async (id: string): Promise<HalfDeveloped | null> => {
    const rec = byId.get(id);
    if (!rec || !likely.has(id) || rec.kind !== 'raw' || !canDevelopRaw) return null;
    const file = await bytesOf(rec);
    mark('v3:prewarm-develop', { id, route: 'native' });
    return develop.developHalf(file, { timeoutMs: developTimeoutMs(file.size) });
  };
  /** Each pipeline develop leaves a 'v3:pipeline-develop' mark when it starts ({ id }), for the set-aside spec. */
  const markedDevelop = <F extends ((id: string, signal: AbortSignal) => Promise<unknown>) | undefined>(run: F): F => (run
    ? ((id: string, signal: AbortSignal) => { mark('v3:pipeline-develop', { id }); return run(id, signal); }) as F
    : run);
  /**
   * Pre-warm for highlights (src/core/highlightRecovery.ts): when the pipeline's half develop of a likely pick or a pick
   * is pure white enough that Auto will suggest bringing the highlights back, the offset is read and the half-size
   * recovery made too, on the decoder's background worker and only while that photo is still wanted, so Auto then swaps
   * it in with no develop to wait for. At most RECOVERY_SEEDS are kept (about 70 MB each on a Z 8).
   */
  const prewarmedRecovery = new Map<string, { ev: number; half: Promise<HalfDeveloped | null> }>();
  const wanted = (id: string) => { const rec = byId.get(id); return !!rec && !disposed && (rec.photo.picked || likely.has(id)); };
  const prewarmRecovery = async (rec: Rec, seed: RecoverySeed | null) => {
    let offset: number | null = null;
    try { offset = await develop.recoveryOffset(await bytesOf(rec)); } catch { offset = null; }
    if (rec.recoveryOffset === undefined) rec.recoveryOffset = typeof offset === 'number' && offset < 0 ? offset : null;
    const ev = rec.recoveryOffset;
    mark('v3:recovery-offset', { id: rec.id, ev, prewarm: true });
    if (typeof ev !== 'number' || !wanted(rec.id) || rec.history) return; // already being edited: Auto's own path follows
    const startedAt = now();
    // Kept while it runs too, so an edit asking for the same recovery meanwhile waits for this one instead of making a second.
    const half = bytesOf(rec)
      .then((file) => develop.developHalf(file, { recoveryEv: ev, ...(seed ? { recoverySeed: seed } : {}), background: true, timeoutMs: developTimeoutMs(rec.file.size) }))
      .then((made) => { measureSince('v3:recovery-prewarm', startedAt, { id: rec.id, ev }); return made; })
      .catch(() => null); // the edit's own path develops it when asked
    prewarmedRecovery.delete(rec.id);
    prewarmedRecovery.set(rec.id, { ev, half });
    while (prewarmedRecovery.size > RECOVERY_SEEDS) prewarmedRecovery.delete(prewarmedRecovery.keys().next().value as string);
    if (!(await half) || !wanted(rec.id)) { if (prewarmedRecovery.get(rec.id)?.half === half) prewarmedRecovery.delete(rec.id); }
  };
  const afterPipelineDevelop = <R extends (id: string, signal: AbortSignal) => Promise<unknown>>(run: R | undefined): R | undefined => {
    if (!run) return run;
    return (async (id: string, signal: AbortSignal) => {
      const result = await run(id, signal);
      const rec = byId.get(id);
      if (rec?.kind === 'raw' && isHalfDeveloped(result) && wanted(id)) {
        try {
          const picture = parseRgb16(result.picture, true);
          if (autoWantsRecovery(pureWhiteShare(picture))) {
            // The browser keeps the default half develop and its frame settings, so the recovery is one develop; the apps'
            // native recovery needs none (it is quick on every core).
            const seed = result.settings && develop.route() === 'wasm' ? { picture: result.picture.slice(0), settings: result.settings.slice(0) } : null;
            if (seed) keepSeed(id, seed);
            void prewarmRecovery(rec, seed);
          }
        } catch { /* not a picture this can read: nothing pre-warmed */ }
      }
      return result;
    }) as R;
  };
  const routedRunners = (runners: ReturnType<typeof createPipelineRunners>) => ({
    ...runners,
    develop: develop.route() === 'native' ? afterPipelineDevelop(nativePrewarmDevelop) : !pipelineDevelops(develop.route()) ? undefined : afterPipelineDevelop(markedDevelop(withHybridHalfDevelop(runners.develop, {
      fileOf: (id) => { const rec = byId.get(id); return rec ? bytesOf(rec) : null; },
      megapixelsOf: (id) => { const px = byId.get(id)?.photo.edit.pixels; return px ? (px.width * px.height) / 1e6 : null; },
      onScreen: (id) => id === focusId,
      batch: () => activeRecords().filter((rec) => rec.photo.picked && rec.kind === 'raw' && rec.photo.edit.status !== 'ready').map((rec) => ({ id: rec.id, bytes: rec.file.size })),
    }, serviceAbout))),
  });
  /**
   * What the subject models said about each photo (found.ts subjectSeenFrom): the burst ranking puts a frame with no
   * subject below the frames with one, so Best is never the bare branch after the bird left. Regrouped when it changes.
   */
  const subjectSeenOf = new Map<string, SubjectSeen>();
  /** The subject kind named per photo: a still kind among moving-subject frames is a missed shot (cullGrouping.ts). */
  const subjectKindOf = new Map<string, SubjectKind>();
  const pipeline = createPhotoPipeline({
    plan: poolPlan(),
    // Opt-in cloud analysis goes through the one router (routeStage('analyse'), runHybrid): see cloudAnalyse.ts.
    runners: stubRunners() ?? routedRunners(createPipelineRunners({
      fileOf: (id) => { const rec = byId.get(id); return rec ? bytesOf(rec) : null; },
      // Every added photo whose subject models have not run yet (still measuring included): one consent request names
      // them all (about 45 KB a preview), so one import asks once.
      cloud: createCloudAnalyser({
        // The photo on screen never waits for the consent card: it runs here at once unless already covered.
        onScreen: (id) => id === focusId,
        batch: () => recs.filter((rec) => { const s = pipeline.readiness(rec.id).labels; return s === 'waiting' || s === 'running'; }).map((rec) => ({ id: rec.id, bytes: 45_000 })) }),
    })),
    cache: pipelineCache,
    onChange: (id) => {
      const rec = byId.get(id);
      if (!rec || disposed) return;
      const found = foundFrom(pipeline.results(id));
      rec.photo = { ...rec.photo, ready: pipeline.readiness(id), ...(sameFound(found, rec.photo.found) ? {} : { found: found ?? undefined }) };
      const seen = subjectSeenFrom(pipeline.readiness(id), pipeline.results(id));
      if ((subjectSeenOf.get(id) ?? 'unknown') !== seen) {
        if (seen === 'unknown') subjectSeenOf.delete(id); else subjectSeenOf.set(id, seen);
        scheduleRegroup();
      }
      const kind: SubjectKind | null = isSubjectKind(found?.kind) ? found!.kind as SubjectKind : null;
      if ((subjectKindOf.get(id) ?? null) !== kind) {
        if (kind) subjectKindOf.set(id, kind); else subjectKindOf.delete(id);
        scheduleRegroup();
      }
      // The name follows the new suggestion, except a name the person gave: that is never overwritten (subjectName.ts).
      const name = subjectNameOf(rec);
      if (!sameSubjectName(name, rec.photo.subjectName)) rec.photo = { ...rec.photo, subjectName: name };
      changed();
      if (outlineSettled(id)) { for (const wake of outlineWaiters.get(id) ?? []) wake(); outlineWaiters.delete(id); }
      for (const wake of [...(developWaiters.get(id) ?? [])]) wake();
      if (!rec.outlineAsked && outlineFor(id)) void lateOutline(rec);
      syncLanes();
    },
  });
  // The desktop app measures the machine's free memory and counts its cores (src-tauri resource_sample): the budget then
  // follows those, not the browser's rounded deviceMemory guess (capped at 8 GB) or a web view's capped core count
  // (WebKit, the macOS app's web view, says at most 8). A browser or phone keeps what the page reports.
  void nativeMachine().then((machine) => {
    if (disposed || !machine) return;
    if (machine.cores !== null) device.cores = machine.cores;
    if (machine.freeMemoryBytes !== null) freeMemoryMB = machine.freeMemoryBytes / (1024 * 1024);
    pipeline.scheduler.replan(poolPlan());
    syncLanes();
    // Available memory changes as other apps open and close. While developing, saving or analysing, both pools follow
    // fresh samples: running work finishes, but subsequent admission uses the new budget. Desktop app only.
    if (machine.freeMemoryBytes !== null) {
      let sampling = false;
      memoryTimer = setInterval(() => {
        if (disposed || sampling || (heavy.taken() === 0 && editQueue.length === 0 && exportStops.size === 0 && pipeline.scheduler.pending() === 0)) return;
        // A slow bridge must not accumulate requests or let an older response overwrite a newer budget.
        sampling = true;
        void nativeMachine().then((again) => {
          if (disposed || !again || again.freeMemoryBytes === null) return;
          freeMemoryMB = again.freeMemoryBytes / (1024 * 1024);
          sizeDevelops();
          // syncLanes normally replans only when the worker count changes. Memory alone can change during a long run.
          pipeline.scheduler.replan(poolPlan());
        }).catch(() => undefined).finally(() => { sampling = false; });
      }, MEMORY_RESAMPLE_MS);
      // Never what keeps a process alive (Node runs the engine in tests): a no-op in a browser.
      (memoryTimer as unknown as { unref?: () => void }).unref?.();
    }
  }).catch(() => undefined);
  /** The re-measuring of available memory (desktop app), stopped by dispose. */
  let memoryTimer: ReturnType<typeof setInterval> | null = null;
  /** Edits waiting for the pipeline's half develop of a photo (developedAhead): woken at each change to that photo. */
  const developWaiters = new Map<string, Set<() => void>>();
  /**
   * The pipeline's half develop of this RAW pick, made in the background, taken by the edit instead of developing the
   * same file again (developAhead.ts): waited for while it runs, or briefly while it is about to start.
   */
  const developedAhead = (id: string, fileBytes: number) => takeDevelopedAhead(id, {
    has: (photo) => inPipeline.has(photo),
    state: (photo) => pipeline.readiness(photo).develop,
    take: (photo) => pipeline.takeDevelop(photo),
    onChange: (photo, wake) => {
      const set = developWaiters.get(photo) ?? new Set<() => void>();
      set.add(wake);
      developWaiters.set(photo, set);
      return () => { set.delete(wake); if (!set.size) developWaiters.delete(photo); };
    },
  }, { startWaitMs: DEVELOP_AHEAD_START_WAIT_MS, maxWaitMs: developTimeoutMs(fileBytes) });
  /** Edits waiting a moment for a photo's subject outline (see waitForOutline). */
  const outlineWaiters = new Map<string, (() => void)[]>();
  const outlineSettled = (id: string) => {
    const state = pipeline.readiness(id).mask;
    return state !== 'waiting' && state !== 'running';
  };
  /**
   * The edit's subject should be the same outline Masks and Share use, so an edit that starts while the pipeline is
   * still outlining this photo waits for it, at most OUTLINE_WAIT_MS (the classical subject is used after that).
   */
  /** A model detector's subject box for this photo, for the eye search (eyePoint.ts); never the AF point alone. */
  const detectorBoxOf = (rec: Rec): V3Box | null => {
    const subject = rec.photo.found?.subject;
    return subject && subject.source === 'detector' && subject.confidence !== 'low' ? subject.box : null;
  };
  const waitForOutline = (id: string): Promise<void> => {
    if (!inPipeline.has(id) || outlineSettled(id)) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, OUTLINE_WAIT_MS);
      const list = outlineWaiters.get(id) ?? [];
      list.push(() => { clearTimeout(timer); resolve(); });
      outlineWaiters.set(id, list);
    });
  };
  const inPipeline = new Set<string>();
  let pipelineResume: ReturnType<typeof setTimeout> | null = null;

  /** The bounded preview (≤512 px) as a bitmap, for the model stages; null where bitmaps cannot be made. */
  const previewPicture = async (url: string | null, name: string, rec?: Rec): Promise<PipelinePicture | null> => {
    if (!url || typeof createImageBitmap !== 'function' || typeof fetch !== 'function') return null;
    const bitmap = await createImageBitmap(await (await fetch(url)).blob());
    const picture: PipelinePicture = { width: bitmap.width, height: bitmap.height, source: bitmap, name, release: () => closeBitmap(bitmap) };
    // The screen preview, for a small subject's species crop: queued behind the screen's own requests (wantScreen, not
    // screenPreview, which would drop them), made from the JPEG itself or a RAW's mid preview, never a RAW develop.
    if (rec) picture.larger = async () => {
      if (!screenable(rec)) return null;
      const promise = wantScreen(rec);
      pumpScreen();
      const big = await promise;
      return big && big !== url ? previewPicture(big, name) : null;
    };
    return picture;
  };

  // A photo set aside is never a pick or likely: its develop and pre-warm are let go at once (pipeline setRole), not
  // after the next regroup.
  const roleOf = (photo: V3Photo): PhotoRole => (photo.decision === 'reject' ? 'rest'
    : photo.picked ? 'pick' : likely.has(photo.id) ? 'likely' : photo.tier === 'best' ? 'best' : 'rest');

  // ---------------------------------------------------------------- pre-warm (src/core/prewarmPlan.ts)

  /** The likely picks being got ready before the person chooses, in order (empty once they have picked, or when off). */
  let likely = new Set<string>();
  let likelyOrder: string[] = [];
  const refreshLikely = () => {
    if (disposed) return;
    const picked = activeRecords().filter((rec) => rec.photo.picked).length;
    const { limit } = prewarmLimit({
      enabled: readPrewarmEnabled(), picked, memoryBudgetMB: poolPlan().memoryBudgetMB, phone: isPhoneOrTablet(), battery: batteryNow(),
    });
    let next: string[] = [];
    if (limit > 0 && arrivingCount === 0 && admitting() === 0) {
      const { ids } = choosePicks(pickItems(), { count: suggestedCount(), spreadBursts: true, spreadScenes: true });
      next = prewarmOrder(ids, recs.map((rec) => ({ id: rec.id, tier: rec.photo.tier, score: rec.photo.measures?.score ?? 0 })), limit);
    }
    if (next.length === likelyOrder.length && next.every((id, i) => id === likelyOrder[i])) return;
    const touched = new Set([...likely, ...next]);
    likely = new Set(next);
    likelyOrder = next;
    for (const id of touched) { const rec = byId.get(id); if (rec) syncPipeline(rec); }
    changed();
  };
  const stopPrewarmListening = onPrewarmChange(() => refreshLikely());

  /** How far pre-warm is: a likely pick is ready once its develop (RAW) and subject analyses have settled. */
  const prewarmProgress = (): { done: number; total: number } | null => {
    if (!likelyOrder.length) return null;
    const settledState = (state: string) => state !== 'waiting' && state !== 'running';
    let done = 0;
    for (const id of likelyOrder) {
      const r = pipeline.readiness(id);
      if (settledState(r.develop) && settledState(r.subject) && settledState(r.mask)) done += 1;
    }
    return { done, total: likelyOrder.length };
  };

  /** The SAM 2.1 outline the pipeline drew for a photo, when it is in (the edit then uses it instead of the classical subject). */
  const outlineFor = (id: string) => {
    const mask = pipeline.results(id)?.mask;
    return mask?.source === 'model' && mask.alpha ? mask.alpha : null;
  };

  /** Keep the pipeline's view of a photo current: added once measured with a preview, its role following picks and tiers. */
  function syncPipeline(rec: Rec): void {
    if (disposed) return;
    if (!included(rec)) {
      if (inPipeline.delete(rec.id)) pipeline.remove(rec.id);
      return;
    }
    const p = rec.photo;
    if (p.stage !== 'measured' || !p.thumbUrl) return;
    if (!inPipeline.has(rec.id)) {
      inPipeline.add(rec.id);
      pipeline.add({
        id: rec.id, key: rec.key, isRaw: rec.kind === 'raw', focusBox: p.exif.focusBox ?? null, role: roleOf(p),
        // A pick that came back ready needs no develop ahead: it is developed once, when it is opened.
        prepared: () => byId.get(rec.id)?.cameBackReady === true,
        picture: () => previewPicture(byId.get(rec.id)?.photo.thumbUrl ?? null, rec.file.name, rec),
      });
    } else {
      pipeline.setRole(rec.id, roleOf(p));
    }
  }

  const setEdit = (rec: Rec, patch: Partial<V3EditState>) => {
    rec.photo = { ...rec.photo, edit: { ...rec.photo.edit, ...patch } };
    changed();
  };

  const live = (rec: Rec) => !disposed && byId.get(rec.id) === rec;
  /** The photo's bytes: a picked File as it is; a linked original read from its path now and never kept here. */
  const bytesOf = (rec: Rec): Promise<File> => (isLinked(rec.file) ? rec.file.read() : Promise.resolve(rec.file));

  // ---------------------------------------------------------------- object URLs

  const urls = new Set<string>();
  const urlFor = (blob: Blob) => { const url = URL.createObjectURL(blob); urls.add(url); return url; };
  const revoke = (url: string | null) => { if (url && urls.delete(url)) URL.revokeObjectURL(url); };
  const revokeAll = () => { for (const url of urls) URL.revokeObjectURL(url); urls.clear(); };

  // ---------------------------------------------------------------- persistence

  const currentRecipe = (rec: Rec): PhotoEdit | null => rec.history?.present.recipe ?? rec.restoredRecipe;
  const currentManual = (rec: Rec): Partial<PhotoEdit> | undefined => (rec.history ? rec.history.present.manual : rec.restoredManual);
  const currentOff = (rec: Rec): V3AutoPart[] | undefined => (rec.history ? rec.history.present.off : rec.restoredOff);
  const currentFraming = (rec: Rec): PhotoFraming | null => (rec.history ? rec.history.present.framing ?? null : rec.restoredFraming);

  const savedPhoto = (rec: Rec): PersistedPhoto => {
    const value: PersistedPhoto = {
      decision: rec.photo.decision, rating: rec.photo.rating, picked: rec.photo.picked,
      recipe: currentRecipe(rec), strength: rec.strength,
    };
    const manual = currentManual(rec);
    if (manual && Object.keys(manual).length) value.manual = manual;
    const off = currentOff(rec);
    if (off?.length) value.off = off;
    const framing = currentFraming(rec);
    if (framing && !isWholeFrame(framing)) value.framing = framing;
    if (rec.byHand !== null) value.byHand = rec.byHand;
    if (rec.personName) value.subjectName = rec.personName;
    if (rec.photo.keywords?.length) value.keywords = rec.photo.keywords;
    if (rec.photo.collections?.length) value.collections = rec.photo.collections;
    // Auto's result once the pick has been prepared, so it comes back ready on reopening instead of being analysed again.
    if (rec.photo.edit.auto && value.recipe) value.auto = rec.photo.edit.auto;
    if (!rec.copyOf) {
      const copies = copiesOf(rec).map((copy) => copy.copyNumber);
      for (const pending of rec.pendingCopies) if (!copies.includes(pending.n)) copies.push(pending.n);
      if (copies.length) value.copies = copies.sort((x, y) => x - y);
    }
    return value;
  };
  const persist = (rec: Rec) => {
    if (!disposed) store.write(rec.storageKey ?? rec.key, savedPhoto(rec));
  };
  let backupScope: string | null = null;
  let backupSeed: ReturnType<typeof loadBackupSeed> | null = null;
  // Re-adding a large shoot must not issue hundreds of simultaneous full-file reads.
  let verifyingBackup: Promise<unknown> = Promise.resolve();
  const setBackupProject = (id: string | null) => {
    const scope = restoredProjectId(id);
    if (backupScope !== scope) {
      backupScope = scope;
      backupSeed = scope ? loadBackupSeed(scope).catch(() => null) : null;
    }
  };
  const projectPhotoRemoval = (id: string) => {
    const root = byId.get(id);
    // Removing one version must not appear to remove only that version. The action belongs to the original.
    if (!root || root.copyOf || root.photo.made || !included(root) || snapshot().importing || exportsActive > 0 || !root.photo.restored || saveState === 'failed') return null;
    return { key: root.key, name: root.file.name };
  };
  const setRemovedPhotoKeys = (entries: readonly string[]) => {
    const next = new Set(entries);
    const previous = removedPhotoKeys;
    if (next.size === previous.size && entries.every((key) => previous.has(key))) return;
    removedPhotoKeys = next;
    for (const rec of recs) {
      const key = (rec.copyOf ?? rec).key;
      if (next.has(key) === previous.has(key)) continue;
      if (!included(rec)) {
        unqueue(rec);
        if (focusId === rec.id) focusId = null;
      }
      syncPipeline(rec);
      if (included(rec)) editRestoredPick(rec);
    }
    lastPick = null;
    scheduleRegroup();
    changed();
  };
  const backupProject = async (title: string): Promise<Blob> => {
    const records = activeRecords();
    const roots = records.filter((rec) => !rec.copyOf);
    if (!roots.length || roots.length > BACKUP_PHOTO_LIMIT || admitHead < admitQueue.length ||
      records.some((rec) => rec.photo.stage !== 'measured' || !rec.photo.restored || rec.pendingCopies.length)) {
      throw new Error('Project not ready for backup');
    }
    // Take one consistent collection of the recipes before reading any original.
    const planned = roots.map((rec) => ({
      rec, name: rec.file.name, size: rec.file.size, edit: structuredClone(savedPhoto(rec)),
      copies: copiesOf(rec).map((copy) => ({ number: copy.copyNumber, edit: structuredClone(savedPhoto(copy)) })),
    }));
    const photos: BackupPhoto[] = [];
    for (const { rec, ...photo } of planned) {
      if (!live(rec)) throw new Error('Project closed during backup');
      const bytes = await bytesOf(rec);
      if (bytes.size !== photo.size) throw new Error('Original changed');
      photos.push({ ...photo, sha256: await fingerprint(bytes, rec.importStop?.signal) });
    }
    if (planned.some(({ rec }) => !live(rec))) throw new Error('Project closed during backup');
    return makeBackup(title, photos);
  };

  // ---------------------------------------------------------------- second versions (copies)

  /** The copies of an original, in number order. */
  const copiesOf = (root: Rec): Rec[] => recs.filter((rec) => rec.copyOf === root).sort((x, y) => x.copyNumber - y.copyNumber);

  /**
   * A second version of a photo: the same original file (never copied or written), its own recipe and Undo history,
   * placed right after the original (and its other copies) so it sits beside it in the filmstrip and the picks grid.
   */
  const addCopy = (source: Rec, n: number, saved: PersistedPhoto | null): Rec => {
    const root = source.copyOf ?? source;
    const id = `p${(nextId += 1)}`;
    const recipe = saved ? saved.recipe : currentRecipe(source);
    const strength = saved ? saved.strength : source.strength;
    const framing = saved ? saved.framing ?? null : currentFraming(source);
    // A copy keeps its original's edit route (by hand or with Auto) until it is given its own.
    const byHand = saved ? (typeof saved.byHand === 'boolean' ? saved.byHand : null) : source.byHand;
    const photo: V3Photo = {
      ...root.photo, id, copyOf: root.id, copyNumber: n,
      decision: saved ? saved.decision : source.photo.decision, rating: saved ? saved.rating : source.photo.rating,
      picked: saved ? saved.picked : true,
      keywords: saved ? saved.keywords : source.photo.keywords, collections: saved ? saved.collections : source.photo.collections,
      edit: { ...emptyEdit(), recipe, strength, framing, ...(byHand !== null ? { byHand } : {}), ...(saved ? preparedEdit(saved) : {}) },
    };
    const rec: Rec = {
      id, file: root.file, key: `${root.key}#copy${n}`, storageKey: root.storageKey ? `${root.storageKey}#copy${n}` : undefined, order: root.order, kind: root.kind, photo, history: null, strength,
      restoredRecipe: recipe, restoredManual: saved ? saved.manual : currentManual(source), restoredOff: saved ? saved.off : currentOff(source),
      restoredFraming: framing, editRestored: false, sensorMeasureTried: true, fullPixels: root.fullPixels,
      touched: { decision: !saved, rating: !saved, picked: !saved, edit: false }, renderTimer: null, renderSeq: 0,
      exact: null, exactSeq: 0, stepAt: 0, urgent: false, autoAsked: false, byHand, copyOf: root, copyNumber: n, pendingCopies: [], cameBackReady: Boolean(saved?.recipe && saved.auto),
      // A copy shows the same subject: the name the person gave the original comes with it (or the copy's own, saved).
      personName: saved ? cleanSubjectName(saved.subjectName) : source.personName ?? null,
    };
    rec.photo = { ...rec.photo, subjectName: subjectNameOf(rec) };
    const last = copiesOf(root).pop() ?? root;
    recs.splice(recs.indexOf(last) + 1, 0, rec);
    byId.set(id, rec);
    keys.set(rec.key, rec);
    changed();
    return rec;
  };

  const makeCopy = (id: string): string | null => {
    const source = byId.get(id);
    if (!source || disposed || !editable(source) || source.photo.stage !== 'measured') return null;
    const root = source.copyOf ?? source;
    const taken = new Set([...copiesOf(root).map((copy) => copy.copyNumber), ...root.pendingCopies.map((p) => p.n)]);
    let n = 2;
    while (taken.has(n)) n += 1;
    const rec = addCopy(source, n, null);
    persist(rec);
    persist(root);
    rec.urgent = true;
    queueEdit(rec, true);
    return rec.id;
  };

  // ---------------------------------------------------------------- photos made from several (panorama, focus stack)

  /**
   * A full-size picture for combining photos: an original's own file, or a RAW's full-size develop from its sensor data
   * (the export's develop, in turn with the other full-size work). Never a review preview or a RAW's embedded JPEG: a RAW
   * that cannot be developed here is refused, with the export's own reason.
   */
  const mergeSource = async (id: string, signal?: AbortSignal): Promise<V3MergeSource> => {
    const rec = byId.get(id);
    if (!rec || disposed || rec.photo.stage !== 'measured') throw new Error('msgMergeCannotRead');
    // A copy is the same original file: its own edits are not carried into the new photo.
    const root = rec.copyOf ?? rec;
    signal?.throwIfAborted();
    if (root.kind === 'heic' || root.kind === 'unsupported') throw new Error('msgMergeCannotRead');
    if (root.kind !== 'raw') return { kind: 'picture', blob: await bytesOf(root) };
    if (!canDevelopRaw) throw new Error('msgExportNeedsRawDecoder');
    return runHeavy(HEAVY.exportFile, async () => {
      signal?.throwIfAborted();
      const opened = await developSource(root, true);
      if (!('buffer' in opened.source) || !opened.fromSensor) throw new Error('msgExportRawFailed');
      return { kind: 'rgb16', buffer: opened.source.buffer };
    });
  };

  /** A photo made from several joins the session like an added file, placed right after the last of its sources. */
  const addMade = (file: File, made: V3Made): string | null => {
    if (disposed) return null;
    const id = admitOne(file);
    const rec = id ? byId.get(id) : undefined;
    if (!rec) return null;
    rec.photo = { ...rec.photo, made: { ...made, fromIds: [...made.fromIds], from: [...made.from] } };
    const sources = made.fromIds.map((sid) => byId.get(sid)).filter((source): source is Rec => !!source && source !== rec);
    const last = sources.reduce<Rec | null>((at, source) => (!at || recs.indexOf(source) > recs.indexOf(at) ? source : at), null);
    if (last) {
      const lastCopy = copiesOf(last.copyOf ?? last).pop();
      const after = lastCopy && recs.indexOf(lastCopy) > recs.indexOf(last) ? lastCopy : last;
      recs.splice(recs.indexOf(rec), 1);
      recs.splice(recs.indexOf(after) + 1, 0, rec);
      rec.order = after.order + 0.5;
    }
    changed();
    return rec.id;
  };

  /** Let go of one record and everything held for it (removeMade only: a made photo and its copies). */
  const dropRec = (rec: Rec) => {
    if (rec.renderTimer) { clearTimeout(rec.renderTimer); rec.renderTimer = null; }
    closeBitmap(rec.exact);
    rec.exact = null;
    const queued = editQueue.indexOf(rec.id);
    if (queued >= 0) editQueue.splice(queued, 1);
    const measuring = measureQueue.indexOf(rec);
    if (measuring >= 0) measureQueue.splice(measuring, 1);
    if (inPipeline.delete(rec.id)) pipeline.remove(rec.id);
    screens.delete(rec.id);
    noScreen.delete(rec.id);
    if (focusId === rec.id) focusId = null;
    for (const value of [rec.photo.thumbUrl, rec.photo.screenUrl, ...Object.values(rec.photo.edit)]) {
      if (typeof value === 'string' && value.startsWith('blob:')) revoke(value);
    }
    const at = recs.indexOf(rec);
    if (at >= 0) recs.splice(at, 1);
    byId.delete(rec.id);
    keys.delete(rec.key);
  };

  const removeMade = (id: string): boolean => {
    const rec = byId.get(id);
    if (!rec || disposed || !rec.photo.made || rec.copyOf) return false;
    if (rec.photo.stage === 'arriving') return false;
    for (const one of [...copiesOf(rec), rec]) dropRec(one);
    scheduleRegroup();
    changed();
    return true;
  };

  /** Remembered copies of an original come back once it has been measured (they share its measures). */
  const restoreCopies = (root: Rec) => {
    if (!root.pendingCopies.length || !live(root) || root.photo.stage !== 'measured') return;
    // Not before every saved copy has been read: a copy rebuilt now would lose its saved edit.
    if (root.pendingCopies.some((p) => p.loading)) return;
    const pending = root.pendingCopies;
    root.pendingCopies = [];
    for (const { n, saved } of pending) {
      if (copiesOf(root).some((copy) => copy.copyNumber === n)) continue;
      const rec = addCopy(root, n, saved);
      if (rec.photo.picked && rec.restoredRecipe && !needsRedraw(rec) && autoQueueAllowed(rec)) queueEdit(rec, false);
    }
    scheduleRegroup();
  };

  const restore = async (rec: Rec) => {
    // `restored` turns true only once the kept choices are back (or there are none, or the store could not be read), so
    // anything that fills in choices from elsewhere (XMP sidecars) waits for it and never overrides the person's own.
    let saved: Awaited<ReturnType<typeof store.read>> = null;
    let seeded: BackupPhoto | null = null;
    const scope = backupScope, seed = backupSeed;
    if (scope) {
      rec.storageKey = restoredPhotoKey(scope, rec.key);
      try {
        const backup = await seed;
        if (backup && live(rec)) {
          const check = verifyingBackup.then(() => live(rec) && !rec.importStop?.signal.aborted
            ? matchBackup(backup, rec.file, () => bytesOf(rec), rec.importStop?.signal) : null).catch(() => null);
          verifyingBackup = check;
          seeded = await check;
        }
      } catch { /* no proven match: never apply the backed-up edits */ }
      if (!live(rec)) return;
      if (seeded) rec.storageKey = restoredMatchKey(scope, seeded);
    }
    try { saved = await store.read(rec.storageKey ?? rec.key); } catch { saved = null; }
    saved ??= seeded?.edit ?? null;
    if (!live(rec)) return;
    const restored = { restored: true, ...(scope ? { backupMatched: Boolean(seeded) } : {}) };
    if (!saved) { setPhoto(rec, restored); return; }
    const patch: Partial<V3Photo> = restored;
    if (!rec.touched.decision) patch.decision = saved.decision;
    if (!rec.touched.rating) patch.rating = saved.rating;
    if (!rec.touched.picked) patch.picked = saved.picked && saved.decision !== 'reject';
    if (!rec.touched.name && saved.subjectName) {
      rec.personName = cleanSubjectName(saved.subjectName);
      patch.subjectName = subjectNameOf(rec);
    }
    if (!rec.touched.tags) {
      if (saved.keywords?.length) patch.keywords = saved.keywords;
      if (saved.collections?.length) patch.collections = saved.collections;
    }
    if (!rec.touched.edit && !rec.history && saved.recipe) {
      rec.restoredRecipe = saved.recipe;
      rec.restoredManual = saved.manual;
      rec.restoredOff = saved.off;
      rec.restoredFraming = saved.framing ?? null;
      rec.strength = saved.strength;
      patch.edit = { ...rec.photo.edit, recipe: saved.recipe, strength: saved.strength, framing: saved.framing ?? null, ...preparedEdit(saved) };
      rec.editRestored = true;
      rec.cameBackReady = Boolean(saved.auto);
    }
    // The pick's own route comes back with it: a pick prepared by hand stays by hand after a reload.
    if (rec.byHand === null && typeof saved.byHand === 'boolean') {
      rec.byHand = saved.byHand;
      patch.edit = { ...(patch.edit ?? rec.photo.edit), byHand: saved.byHand };
    }
    setPhoto(rec, patch);
    if (patch.decision !== undefined || patch.rating !== undefined) scheduleRegroup();
    editRestoredPick(rec);
    if (!rec.copyOf && saved.copies?.length) {
      // Reserve the saved numbers before reading them: a copy made meanwhile (Ctrl+') must not take "Copy 2" and
      // overwrite the stored one.
      rec.pendingCopies = saved.copies.map((n) => ({ n, saved: null, loading: true }));
      const found = await Promise.all(saved.copies.map(async (n) => ({ n, saved: await store.read(`${rec.storageKey ?? rec.key}#copy${n}`) ?? seeded?.copies.find((copy) => copy.number === n)?.edit ?? null })));
      if (!live(rec)) return;
      for (const read of found) {
        const pending = rec.pendingCopies.find((p) => p.n === read.n);
        if (pending) { pending.saved = read.saved; pending.loading = false; }
      }
      restoreCopies(rec);
    }
  };

  /**
   * A pick prepared in an earlier session (its Auto result was kept with the recipe) comes back ready, as it was: it is
   * drawn again only when it is opened (setFocus, an export), never analysed again by itself and never put back in the
   * edit queue. Without a kept Auto result (kept before 1 Dec 2026) it is prepared again, as before.
   */
  const preparedEdit = (saved: PersistedPhoto): Partial<V3EditState> => {
    if (!saved.recipe || !saved.auto) return {};
    return {
      status: saved.auto.verdict === 'left-as-shot' ? 'left-as-shot' : 'ready', progress: 1, auto: saved.auto,
      autoParts: partsState(saved.auto.recipe, saved.off), renderState: 'preview', exactAt: null,
    };
  };
  /** A reopened pick that is ready but has no working copy in this session yet: it needs drawing when it is opened. */
  const needsRedraw = (rec: Rec) => !rec.history && !!rec.restoredRecipe
    && (rec.photo.edit.status === 'ready' || rec.photo.edit.status === 'left-as-shot');

  /** A pick that came back with its recipe from an earlier session is rendered again once it has been measured. */
  const editRestoredPick = (rec: Rec) => {
    if (!rec.editRestored || !live(rec) || !included(rec) || rec.photo.stage === 'arriving') return;
    if (rec.photo.stage !== 'measured' || rec.touched.edit) { rec.editRestored = false; return; }
    if (!rec.photo.picked) return; // not a pick now: edited if it is picked again by hand
    rec.editRestored = false;
    // Unticked "Auto edit all": a reopened pick waits to be opened, prepared by hand, not edited in the background.
    if (waitingForEdit(rec) && autoQueueAllowed(rec)) queueEdit(rec, false);
  };

  // ---------------------------------------------------------------- measure pool

  interface Slot { worker: Worker; job: number | null }
  interface Running { rec: Rec; slot: Slot; timer?: ReturnType<typeof setTimeout> }
  const slots: Slot[] = [];
  const measureQueue: Rec[] = [];
  const running = new Map<number, Running>();
  let nextJob = 0;

  const startSlot = (): Slot => {
    const worker = new Worker(new URL('./measureWorker.ts', import.meta.url), { type: 'module' });
    const slot: Slot = { worker, job: null };
    worker.onmessage = (event: MessageEvent<MeasureReply>) => finishMeasure(slot, event.data);
    worker.onerror = (event) => {
      event.preventDefault();
      failSlot(slot, 'problemCouldNotRead');
    };
    return slot;
  };

  /** A worker died or stalled on a file: that photo is unreadable (said plainly), the worker is replaced. */
  const failSlot = (slot: Slot, problem: string) => {
    const job = slot.job;
    const index = slots.indexOf(slot);
    slot.job = null;
    slot.worker.terminate();
    if (index >= 0) slots.splice(index, 1);
    if (job !== null) {
      const run = running.get(job);
      running.delete(job);
      if (run) {
        clearTimeout(run.timer);
        if (live(run.rec)) setPhoto(run.rec, { stage: 'unreadable', problem });
        scheduleRegroup();
      }
    }
    pumpMeasure();
  };

  const finishMeasure = (slot: Slot, reply: MeasureReply) => {
    const run = running.get(reply.job);
    if (slot.job === reply.job) slot.job = null;
    if (run) {
      running.delete(reply.job);
      clearTimeout(run.timer);
      const { rec } = run;
      if (live(rec)) {
        if (reply.type === 'failed' && reply.problem === 'problemNoPreview' && rec.kind === 'raw' && canDevelopRaw && !rec.sensorMeasureTried) {
          // No preview inside the RAW, but this browser develops RAW: measure a picture developed from the sensor data.
          rec.sensorMeasureTried = true;
          void measureFromSensor(rec, reply.exif);
        } else {
          applyMeasure(rec, reply);
        }
      }
    }
    pumpMeasure();
  };

  const applyMeasure = (rec: Rec, reply: MeasureReply, fromCache = false, keptPlace?: V3Place) => {
    if (reply.type === 'measured') {
      if (rec.kind === 'heic') canDecodeHeic = true;
      // Kept for the next session (only the original's own record; copies share it). A failure is never kept: tried again.
      const keeps = !rec.copyOf && !!rec.fingerprint && rec.kind !== 'unsupported';
      const keep = (place?: V3Place) => {
        if (!keeps || !rec.fingerprint || rec.kind === 'unsupported') return;
        measureCache.write(rec.key, {
          version: MEASURE_VERSION, fingerprint: rec.fingerprint, kind: rec.kind, exif: reply.exif, measures: reply.measures,
          thumb: reply.thumb, width: reply.width, height: reply.height, fullPixels: rec.fullPixels, usedAt: Date.now(), ...(place ? { place } : {}),
        });
      };
      const gps = reply.exif.gps;
      // A photo with GPS is kept once its place is named (below), so the kept entry carries it.
      if (!fromCache && !gps) keep();
      setPhoto(rec, { stage: 'measured', exif: reply.exif, measures: reply.measures, thumbUrl: urlFor(reply.thumb), problem: null, ...(keptPlace ? { place: keptPlace } : {}) });
      // Its place names, worked out once on this device (the table is read only now, when a photo has GPS).
      if (gps && !keptPlace) {
        void placeFor(gps).catch(() => null).then((place) => {
          if (!live(rec)) return;
          // null: the table could not be read this session, so the place stays unknown (never a guess).
          for (const one of [rec, ...copiesOf(rec)]) setPhoto(one, { place: place ?? null });
          if (place || !fromCache) keep(place ?? undefined);
        });
      }
    } else {
      if (rec.kind === 'heic' && reply.problem === 'problemHeicNotSupported' && canDecodeHeic === null) canDecodeHeic = false;
      setPhoto(rec, { stage: 'unreadable', exif: reply.exif, problem: reply.problem });
    }
    scheduleRegroup();
    editRestoredPick(rec);
    restoreCopies(rec);
  };

  /**
   * A RAW with no embedded preview, measured from a picture developed from its sensor data. The develop is full size,
   * so it runs under the one-at-a-time lock, which is held until a measure worker of its own has shrunk the picture.
   */
  const measureFromSensor = (rec: Rec, exif: V3Exif) => runHeavy(HEAVY.sensorMeasure, async () => {
    if (!live(rec)) return;
    let reply: MeasureReply;
    try {
      const file = await bytesOf(rec);
      const sensor = await develop.developFull(file, { timeoutMs: developTimeoutMs(file.size) });
      if (!live(rec)) return;
      rec.fullPixels = rgb16Size(sensor) ?? rec.fullPixels;
      reply = await measureOnce({ type: 'measure', job: (nextJob += 1), file, name: rec.file.name, kind: rec.kind, sensor }, [sensor]);
    } catch {
      reply = { type: 'failed', job: 0, exif, problem: 'problemNoPreview' };
    }
    if (!live(rec)) return;
    applyMeasure(rec, reply.type === 'failed' ? { ...reply, problem: 'problemNoPreview' } : reply);
  });

  /** One measure in a worker of its own, stopped afterwards (or when it runs out of time). */
  const measureOnce = (job: MeasureJob, transfer: Transferable[]) => new Promise<MeasureReply>((resolve, reject) => {
    const worker = new Worker(new URL('./measureWorker.ts', import.meta.url), { type: 'module' });
    let timer: ReturnType<typeof setTimeout> | null = null;
    const end = () => { if (timer) clearTimeout(timer); timer = null; worker.terminate(); };
    timer = setTimeout(() => { end(); reject(new Error('problemMeasureTimedOut')); }, MEASURE_TIMEOUT_MS);
    worker.onmessage = (event: MessageEvent<MeasureReply>) => { end(); resolve(event.data); };
    worker.onerror = (event) => { event.preventDefault(); end(); reject(new Error('problemCouldNotRead')); };
    worker.postMessage(job, transfer);
  });

  /**
   * What the measure worker needs from a photo: the file (for a linked RAW only its EXIF head, with the camera's
   * embedded previews read by ranges, rangedMeasure.ts), never the whole original across the bridge when that is not
   * needed. Anything else, or if ranged reading fails: the whole file. Throws when the original is gone or changed.
   */
  const loadMeasureInputs = async (rec: Rec): Promise<{ file: File; prefetched?: MeasureJob['prefetched'] }> => {
    const ranged = isLinked(rec.file) && rec.kind === 'raw' && rec.file.openRanges
      ? await rangedMeasureInputs(rec.file.openRanges.bind(rec.file) as never, rec.file.name, rec.file.lastModified,
        { mid: extractMidRawPreview, chain: [extractThumbRawPreview, extractRawPreview, extractSmallRawPreview] }, EXIF_HEAD_BYTES).catch(() => null)
      : null;
    return ranged ? { file: ranged.head, prefetched: ranged.prefetched } : { file: await bytesOf(rec) };
  };

  /**
   * Linked originals (desktop app): their inputs are read a few photos ahead of the measure workers, so a worker that
   * frees up finds the next photo's previews already read instead of waiting on the bridge (about 0.3 s a NEF, measured
   * 1 Dec 2026). The same reads, the same bytes and the same identity checks, only sooner; at most one batch per worker.
   * Files from the browser's picker are read by the worker itself, as before.
   */
  const measureAhead = new Map<Rec, Promise<{ file: File; prefetched?: MeasureJob['prefetched'] }>>();
  const readAhead = () => {
    for (const rec of measureAhead.keys()) if (!live(rec)) measureAhead.delete(rec);
    const limit = Math.max(2, slots.length);
    for (const rec of measureQueue) {
      if (measureAhead.size >= limit) break;
      if (measureAhead.has(rec) || importPaused(rec) || !live(rec) || !isLinked(rec.file) || rec.photo.stage !== 'arriving') continue;
      const inputs = withinMeasureTime(loadMeasureInputs(rec), rec.importStop?.signal);
      inputs.catch(() => undefined); // handled when the photo's turn comes
      measureAhead.set(rec, inputs);
    }
  };
  const measureInputsFor = (rec: Rec) => {
    const ahead = measureAhead.get(rec);
    measureAhead.delete(rec);
    return ahead ?? withinMeasureTime(loadMeasureInputs(rec), rec.importStop?.signal);
  };

  const dispatch = async (slot: Slot, rec: Rec) => {
    const job = (nextJob += 1);
    slot.job = job;
    const run: Running = { rec, slot };
    running.set(job, run);
    let picture: Blob | undefined;
    let prefetched: MeasureJob['prefetched'];
    let file: File;
    try {
      ({ file, prefetched } = await measureInputsFor(rec));
      readAhead();
    } catch (error) {
      if (slot.job !== job) return;
      // A linked original that is gone or changed since it was added: said plainly, never another file's pixels.
      slot.job = null;
      running.delete(job);
      if (live(rec)) { setPhoto(rec, { stage: 'unreadable', problem: error instanceof Error && error.message === 'problemMeasureTimedOut' ? error.message : 'problemCouldNotRead' }); scheduleRegroup(); }
      pumpMeasure();
      return;
    }
    if (rec.kind === 'heic') {
      try {
        picture = await withinMeasureTime(decodeHeifForDisplay(file), rec.importStop?.signal);
      } catch {
        if (slot.job !== job) return;
        slot.job = null;
        running.delete(job);
        if (canDecodeHeic === null) canDecodeHeic = false;
        if (live(rec)) { setPhoto(rec, { stage: 'unreadable', problem: 'problemHeicNotSupported' }); scheduleRegroup(); }
        pumpMeasure();
        return;
      }
    }
    if (!live(rec) || slot.job !== job) { if (slot.job === job) slot.job = null; running.delete(job); pumpMeasure(); return; }
    run.timer = setTimeout(() => { if (slot.job === job) failSlot(slot, 'problemMeasureTimedOut'); }, MEASURE_TIMEOUT_MS);
    const message: MeasureJob = { type: 'measure', job, file, name: rec.file.name, kind: rec.kind, ...(picture ? { picture } : {}), ...(prefetched ? { prefetched } : {}) };
    try { slot.worker.postMessage(message); } catch { failSlot(slot, 'problemCouldNotRead'); }
  };

  /** Measure workers busy now: measuring a photo, or holding one while its HEIC is decoded. */
  const measuringNow = () => slots.reduce((busy, slot) => busy + (slot.job !== null ? 1 : 0), 0);

  /**
   * The import lane shrank (an edit or export began, or the import ended): idle measure workers beyond it are let go
   * now, a worker measuring a photo only once it has finished (the next pump).
   */
  const trimMeasure = () => {
    const limit = measureWorkers(budget);
    for (let at = slots.length - 1; at >= 0 && slots.length > limit; at -= 1) {
      if (slots[at].job !== null) continue;
      slots[at].worker.terminate();
      slots.splice(at, 1);
    }
  };

  const importPaused = (rec: Rec) => !!rec.importId && jobs.get(rec.importId)?.status === 'paused';

  /** A measure waiting for a held slider to be let go (workPriority.ts: no new import work while one is held). */
  let measureResume: ReturnType<typeof setTimeout> | null = null;
  const pumpMeasure = () => {
    if (disposed) return;
    const may = backgroundMayStart(drag, now());
    if (!may.ok) {
      if (!measureResume) measureResume = setTimeout(() => { measureResume = null; pumpMeasure(); }, may.waitMs);
      return;
    }
    syncLanes();
    trimMeasure();
    while (measureQueue.length) {
      const next = measureQueue.findIndex((rec) => !importPaused(rec));
      if (next < 0) break;
      if (slots.length < measureWorkers(budget)) slots.push(startSlot());
      const slot = slots.find((candidate) => candidate.job === null);
      if (!slot) { readAhead(); return; }
      const [rec] = measureQueue.splice(next, 1);
      if (!live(rec) || rec.photo.stage !== 'arriving') continue;
      void dispatch(slot, rec);
    }
    readAhead();
    syncLanes();
  };

  // ---------------------------------------------------------------- intake

  let intakeChain: Promise<void> = Promise.resolve();
  const pausedIntake = new Set<Rec>();

  /**
   * A linked original's first bytes (the format check and its fingerprint) are asked for when it is admitted, up to HEAD_AHEAD at once, and
   * taken by `intake` in the order chosen. Each is a few calls across the desktop bridge (about 70 ms, measured 1 Dec
   * 2026); one after another they were about half of a 500-photo desktop import. Same reads, same order of photos.
   */
  const headAhead = new Map<Rec, Promise<Uint8Array | null>>();
  let headsReading = 0;
  const headWaiting: (() => void)[] = [];
  const readHead = async (rec: Rec): Promise<Uint8Array | null> => {
    if (!isLinked(rec.file)) return new Uint8Array(await withinMeasureTime(rec.file.slice(0, FINGERPRINT_BYTES).arrayBuffer(), rec.importStop?.signal));
    if (headsReading >= HEAD_AHEAD) await new Promise<void>((go) => headWaiting.push(go));
    headsReading += 1;
    try {
      return live(rec) ? await withinMeasureTime(rec.file.head(FINGERPRINT_BYTES), rec.importStop?.signal) : null;
    } finally {
      headsReading -= 1;
      headWaiting.shift()?.();
    }
  };
  const headFor = (rec: Rec) => {
    const ahead = headAhead.get(rec);
    headAhead.delete(rec);
    return ahead ?? readHead(rec);
  };

  const intake = async (rec: Rec) => {
    if (!live(rec)) return;
    if (importPaused(rec)) { pausedIntake.add(rec); return; }
    let head: Uint8Array | null = null;
    try {
      // The format check needs HEAD_BYTES; the first FINGERPRINT_BYTES also tell this file from any other (measureCache.ts).
      head = await headFor(rec);
    } catch (error) {
      if (live(rec) && error instanceof Error && error.message === 'problemMeasureTimedOut') {
        setPhoto(rec, { stage: 'unreadable', problem: error.message });
        scheduleRegroup();
        return;
      }
      head = null;
    }
    if (!live(rec)) return;
    const kind = detectKind(rec.file.name, head ? head.subarray(0, HEAD_BYTES) : null);
    rec.kind = kind;
    if (head === null) { setPhoto(rec, { kind, stage: 'unreadable', problem: 'problemCouldNotRead' }); scheduleRegroup(); return; }
    if (kind === 'unsupported') { setPhoto(rec, { kind, stage: 'unreadable', problem: 'problemUnsupportedFormat' }); scheduleRegroup(); return; }
    if (kind !== rec.photo.kind) setPhoto(rec, { kind });
    const fingerprint = fingerprintOf(head, rec.file.size);
    rec.fingerprint = fingerprint;
    // Measured in an earlier session, this very file and the same way: shown at once, not measured again. Looked up off
    // the intake chain, so a new import (nothing kept) is never held up by it.
    void withinMeasureTime(measureCache.read(rec.key), rec.importStop?.signal).then((kept) => {
      if (!live(rec) || rec.photo.stage !== 'arriving') return;
      if (entryFits(kept, { fingerprint, kind })) {
        if (kept.fullPixels) rec.fullPixels = kept.fullPixels;
        keptMeasures += 1;
        applyMeasure(rec, { type: 'measured', job: 0, exif: kept.exif, measures: kept.measures, thumb: kept.thumb, width: kept.width, height: kept.height }, true, kept.place);
        return;
      }
      measureQueue.push(rec);
      pumpMeasure();
    }, () => { if (live(rec) && rec.photo.stage === 'arriving') { measureQueue.push(rec); pumpMeasure(); } });
  };

  /**
   * Files chosen but not yet admitted. Admitting one asks the browser for its size and date (a file-system look-up on
   * the page's own thread: about 0.75 ms each, 1.5 s for 2,000 files), so files are admitted in short slices: the first
   * photos go to the measure workers at once and the page keeps drawing. Every file is admitted, in the order chosen.
   */
  const admitQueue: Source[] = [];
  let admitHead = 0;
  let admitTimer: ReturnType<typeof setTimeout> | null = null;
  const admitting = () => admitQueue.length - admitHead;

  /** Files waiting to be admitted, each with the import job it belongs to. */
  const admitJob: string[] = [];

  const addFiles: V3Engine['addFiles'] = (files, options) => {
    if (disposed || !files.length) return;
    mark('v3:add', { files: files.length });
    const jobId = `j${(nextJobId += 1)}`;
    jobs.set(jobId, newJob(jobId, 'import', null, files.length, Date.now()));
    jobPhotos.set(jobId, { ids: [], admitted: false, onStopped: options?.onStopped });
    for (const file of files) { admitQueue.push(file); admitJob.push(jobId); }
    if (!admitTimer) admitSlice();
  };

  const admitSlice = () => {
    admitTimer = null;
    if (disposed) return;
    const started = performance.now();
    // A hidden tab draws no frames, so there is nothing to keep smooth, and its timers are slowed to about one a second
    // (far more after five minutes): 2,000 files in slices would take minutes to admit. Admit the rest at once.
    const hidden = typeof document !== 'undefined' && document.hidden === true;
    let admitted = 0;
    while (admitHead < admitQueue.length && (hidden || admitted < ADMIT_MIN_FILES || performance.now() - started < ADMIT_SLICE_MS)) {
      const jobId = admitJob[admitHead];
      const id = !jobs.has(jobId) || jobs.get(jobId)?.status === 'stopped' ? null : admitOne(admitQueue[admitHead], jobId);
      const follow = jobPhotos.get(jobId);
      if (follow && id) follow.ids.push(id);
      admitHead += 1;
      admitted += 1;
      // The last file of this import has been admitted: its receipt can end once they are all read.
      if (follow && admitJob[admitHead] !== jobId) follow.admitted = true;
    }
    if (admitHead >= admitQueue.length) { admitQueue.length = 0; admitJob.length = 0; admitHead = 0; }
    else admitTimer = setTimeout(admitSlice, 0);
    changed();
  };

  /** Admit one file; returns its photo id, or null when it is already here (the same file twice is one photo). */
  const admitOne = (file: Source, importId?: string): string | null => {
    const key = photoKey(file);
    if (keys.has(key)) return null;
    const id = `p${(nextId += 1)}`;
    const photo: V3Photo = {
      id, name: file.name, size: file.size, kind: kindFromName(file.name), stage: 'arriving', exif: {},
      ...(backupScope ? { backupProjectId: backupScope } : {}),
      thumbUrl: null, measures: null, groupId: id, groupRank: 0, groupSize: 1, scene: 0, tier: null,
      decision: null, rating: 0, picked: false, edit: emptyEdit(), problem: null, restored: false,
    };
    const rec: Rec = {
      id, file, key, importId, importStop: new AbortController(), order: (nextOrder += 1), kind: photo.kind, photo, history: null, strength: 1, restoredRecipe: null,
      restoredManual: undefined, restoredOff: undefined, restoredFraming: null, editRestored: false, sensorMeasureTried: false, fullPixels: null,
      touched: { decision: false, rating: false, picked: false, edit: false }, renderTimer: null, renderSeq: 0,
      exact: null, exactSeq: 0, stepAt: 0, urgent: false, autoAsked: false, byHand: null, copyOf: null, copyNumber: 0, pendingCopies: [],
    };
    recs.push(rec);
    arrivingCount += 1;
    byId.set(id, rec);
    keys.set(key, rec);
    void restore(rec);
    if (isLinked(file) && !importPaused(rec)) {
      const head = readHead(rec);
      head.catch(() => undefined); // a failed read is reported by intake, as before
      headAhead.set(rec, head);
    }
    intakeChain = intakeChain.then(() => intake(rec)).catch(() => undefined);
    return id;
  };

  // ---------------------------------------------------------------- grouping and tiers

  let regroupTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleRegroup = () => {
    if (regroupTimer || disposed) return;
    regroupTimer = setTimeout(() => { regroupTimer = null; regroup(); }, REGROUP_DELAY_MS);
  };

  /**
   * [cull-real-photos] JPEG id → RAW id for each RAW + JPEG pair (one shot): the RAW is grouped, tiered and picked, its
   * camera JPEG sits beside it untiered. A RAW that could not be read leaves its JPEG a photo of its own.
   */
  const capturePairs = () => pairCaptures(activeRecords().filter((rec) => rec.photo.stage !== 'unreadable' && !rec.copyOf).map((rec) => {
    return { id: rec.id, name: rec.file.name, folder: folderOf(rec.file), ...(rec.photo.exif.takenAt !== undefined ? { takenAt: rec.photo.exif.takenAt } : {}) };
  }));

  const regroup = () => {
    const pairs = capturePairs();
    const measured = activeRecords().filter((rec) => rec.photo.stage === 'measured' && rec.photo.measures && !pairs.has(rec.id) && !rec.copyOf);
    const inputs: GroupInput[] = measured.map((rec) => {
      const m = rec.photo.measures!;
      const camera = [rec.photo.exif.make, rec.photo.exif.model].filter((part) => typeof part === 'string' && part.trim()).join(' ');
      return {
        id: rec.id, order: rec.order, ...(rec.photo.exif.takenAt !== undefined ? { takenAt: rec.photo.exif.takenAt } : {}),
        ...(camera ? { camera } : {}), dhash: m.dhash, meanLab: m.meanLab, score: m.score,
        decision: rec.photo.decision, rating: rec.photo.rating,
        // [cull-real-photos] subject detail, the sky-robust hash mask and where the subject is (optional measures extras).
        ...burstExtras(m as { subjectDetail?: unknown; dhashMask?: unknown; focusWindow?: unknown }),
        // Did the subject models find anything here (absent: unknown, as with every model off)?
        ...(subjectSeenOf.has(rec.id) ? { subjectSeen: subjectSeenOf.get(rec.id)! } : {}),
        ...(subjectKindOf.has(rec.id) ? { subjectKind: subjectKindOf.get(rec.id)! } : {}),
      };
    });
    let places: Map<string, GroupPlace>;
    try {
      places = groupShoot(inputs);
    } catch {
      places = new Map();
    }
    // The tier is measured only: Best is the measured best of its group (cullGrouping measuredRank: subject detail in
    // its tie bands, then score). The group's own order (groupRank) puts the person's stars and keeps first, but that
    // never changes which frame is measured Best (section 9). [cull-real-photos] Best is also held to the shoot's own cut
    // (bestScoreCut over each group's measured best), and the camera JPEG of a RAW + JPEG pair shows its RAW's tier.
    // A frame the models found empty while its scene has the subject elsewhere is never Best ("To look at", labelled
    // "No subject found", never set aside), and is not one of the burst tops that set the shoot's Best cut.
    const bestCut = bestScoreCut(inputs.filter((input) => places.get(input.id)?.measuredRank === 0 && !places.get(input.id)?.subjectElsewhere).map((input) => input.score), inputs.length);
    const partners = pairPartners(pairs);
    for (const rec of activeRecords()) {
      // [best-raw-pairs] each file of a RAW + JPEG pair names the other, so the pair counts once and shows "RAW + JPEG".
      const pairedWith = rec.copyOf ? undefined : partners.get(rec.id);
      if (rec.photo.pairedWith !== pairedWith) setPhoto(rec, { pairedWith });
      if (rec.copyOf) {
        // A copy sits in its original's place: same burst, scene and tier (it is the same shot).
        const o = rec.copyOf.photo, p = rec.photo;
        if (p.groupId !== o.groupId || p.groupRank !== o.groupRank || p.groupSize !== o.groupSize || p.scene !== o.scene || p.tier !== o.tier || !!p.noSubject !== !!o.noSubject) {
          setPhoto(rec, { groupId: o.groupId, groupRank: o.groupRank, groupSize: o.groupSize, scene: o.scene, tier: o.tier, noSubject: !!o.noSubject });
        }
        continue;
      }
      const partner = pairs.get(rec.id);
      const own = places.get(partner ?? rec.id);
      const place = own ? { groupId: own.groupId, groupRank: own.groupRank, groupSize: own.groupSize, scene: own.scene } : { groupId: rec.id, groupRank: 0, groupSize: 1, scene: 0 };
      const measuredRank = own ? own.measuredRank : 0;
      const judged = partner ? byId.get(partner)?.photo : rec.photo;
      const noSubject = !!own?.subjectElsewhere;
      const tier = own && judged?.measures && judged.stage === 'measured' ? tierFor(judged.measures.score, measuredRank, bestCut, noSubject)
        : !partner && rec.photo.measures && rec.photo.stage === 'measured' ? tierFor(rec.photo.measures.score, measuredRank, bestCut, noSubject) : null;
      const p = rec.photo;
      if (p.groupId !== place.groupId || p.groupRank !== place.groupRank || p.groupSize !== place.groupSize || p.scene !== place.scene || p.tier !== tier || !!p.noSubject !== noSubject) {
        setPhoto(rec, { ...place, tier, noSubject });
      }
    }
    if (arrivingCount === 0 && admitting() === 0) mark('v3:grouped', groupSummary());
    // With the tiers in, the likely picks can be got ready (pre-warm).
    refreshLikely();
  };

  /** What the benchmark checks once everything is measured: nothing lost, nothing rejected, unreadable files named. */
  const groupSummary = () => {
    const tiers = { best: 0, good: 0, review: 0 };
    const groups = new Set<string>();
    const scenes = new Set<number>();
    const unreadable: { name: string; problem: string | null }[] = [];
    let measured = 0, rejected = 0;
    for (const rec of recs) {
      const p = rec.photo;
      if (p.stage === 'measured') { measured += 1; groups.add(p.groupId); scenes.add(p.scene); }
      if (p.stage === 'unreadable') unreadable.push({ name: p.name, problem: p.problem });
      if (p.tier) tiers[p.tier] += 1;
      if (p.decision === 'reject') rejected += 1;
    }
    return { total: recs.length, measured, unreadable, rejected, tiers, groups: groups.size, scenes: scenes.size };
  };

  // ---------------------------------------------------------------- decisions and picks

  /** [cull-real-photos] This photo and, for a RAW + JPEG pair, the other file of the shot: one decision covers both. */
  const withPartner = (id: string): string[] => {
    const pairs = capturePairs();
    const partner = pairs.get(id) ?? [...pairs].find(([, raw]) => raw === id)?.[0];
    return partner ? [id, partner] : [id];
  };

  const setDecision = (id: string, decision: V3Decision) => {
    for (const one of withPartner(id)) decideOne(one, decision);
  };

  const decideOne = (id: string, decision: V3Decision) => {
    const rec = byId.get(id);
    if (!rec || (decision !== 'keep' && decision !== 'reject' && decision !== null)) return;
    rec.touched.decision = true;
    const patch: Partial<V3Photo> = { decision };
    // A rejected photo is never one of the picks (the person's word wins over the suggestion).
    if (decision === 'reject' && rec.photo.picked) { patch.picked = false; rec.touched.picked = true; unqueue(rec); }
    setPhoto(rec, patch);
    persist(rec);
    // The person's choice holds its burst's first place, so the suggestion tiers follow it.
    scheduleRegroup();
  };

  const setRating = (id: string, rating: number) => {
    if (!Number.isFinite(rating)) return;
    for (const one of withPartner(id)) {
      const rec = byId.get(one);
      if (!rec) continue;
      rec.touched.rating = true;
      setPhoto(rec, { rating: clamp(Math.round(rating), 0, 5) });
      persist(rec);
    }
    scheduleRegroup();
  };

  const sameList = (a: readonly string[] | undefined, b: readonly string[]) => (a ?? []).join('\n') === b.join('\n');
  const setTags = (changes: readonly { id: string; keywords?: readonly string[]; collections?: readonly string[] }[]): number => {
    if (!Array.isArray(changes)) return 0;
    let count = 0;
    for (const change of changes) {
      if (!change || typeof change.id !== 'string') continue;
      const keywords = change.keywords ? sanitiseKeywords(change.keywords) : null;
      const collections = change.collections ? sanitiseCollections(change.collections) : null;
      // A RAW + JPEG pair is one shot: its keywords and collections cover both.
      for (const one of withPartner(change.id)) {
        const rec = byId.get(one);
        if (!rec) continue;
        const patch: Partial<V3Photo> = {};
        if (keywords && !sameList(rec.photo.keywords, keywords)) patch.keywords = keywords;
        if (collections && !sameList(rec.photo.collections, collections)) patch.collections = collections;
        rec.touched.tags = true;
        if (!Object.keys(patch).length) continue;
        setPhoto(rec, patch);
        persist(rec);
        count += 1;
      }
    }
    return count;
  };

  const setSubjectNames = (changes: readonly { id: string; name: string | null }[]): number => {
    if (!Array.isArray(changes)) return 0;
    let count = 0;
    for (const change of changes) {
      if (!change || typeof change.id !== 'string') continue;
      // A RAW + JPEG pair is one shot: one name covers both, as one decision does.
      for (const one of withPartner(change.id)) {
        const rec = byId.get(one);
        if (!rec) continue;
        const name = cleanSubjectName(change.name);
        rec.touched.name = true;
        if ((rec.personName ?? null) === name) continue;
        rec.personName = name;
        setPhoto(rec, { subjectName: subjectNameOf(rec) });
        persist(rec);
        count += 1;
      }
    }
    return count;
  };

  // X9: the live shoot's genre re-orders suggestions among frames of the same standing. Auto adds nothing.
  const genreScoreOf = (rec: Rec): { genreScore?: number } => {
    const genre = currentShootGenre();
    if (genre === 'auto' || !rec.photo.measures) return {};
    const focus = rec.photo.measures.focusSharpness;
    const value = genreRankScore(rec.photo.measures.score, {
      subjectFound: rec.photo.noSubject ? false : null,
      subjectSharpness: typeof focus === 'number' ? focus * 100 : null,
      detail: null,
    }, genre);
    return value === null ? {} : { genreScore: value };
  };
  const pickItems = (pairs = capturePairs()): PickItem[] => activeRecords()
      .filter((rec) => rec.photo.stage === 'measured' && rec.photo.measures && !pairs.has(rec.id) && !rec.copyOf)
      .map((rec) => ({
        // "Your choice": the person's own stars, else the camera's rating from the file, put a photo in first. It never
        // changes the measured tier, and a camera reject mark is never a decision.
        id: rec.id, order: rec.order, score: rec.photo.measures!.score, decision: rec.photo.decision, rating: choiceRating(rec.photo),
        groupId: rec.photo.groupId, groupRank: rec.photo.groupRank, scene: rec.photo.scene,
        // An empty frame (the subject elsewhere in its scene) is never a burst's Pick while a frame with the subject is there.
        ...(rec.photo.noSubject ? { subjectElsewhere: true } : {}),
        ...genreScoreOf(rec),
        ...(rec.photo.exif.takenAt !== undefined ? { takenAt: rec.photo.exif.takenAt } : {}),
      }));

  const pick = (request: V3PickRequest): V3PickSummary => {
    const pairs = capturePairs(); // [cull-real-photos] the camera JPEG of a RAW + JPEG pair is never picked as well
    const items: PickItem[] = pickItems(pairs);
    const count = Number.isFinite(request.count) ? Math.max(0, Math.round(request.count)) : 0;
    const { ids, summary } = choosePicks(items, { count, spreadBursts: request.spreadBursts !== false, spreadScenes: request.spreadScenes !== false });
    const chosen = new Set(ids);
    for (const rec of activeRecords()) {
      if (rec.copyOf) continue; // a copy was made by hand: the suggestion never takes it out
      const picked = chosen.has(rec.id);
      rec.touched.picked = true;
      if (rec.photo.picked !== picked) {
        setPhoto(rec, { picked });
        if (!picked) unqueue(rec);
        persist(rec);
      }
    }
    lastPick = { ...summary };
    refreshLikely(); // the person has chosen: pre-warm stops, and what it made goes to the picks
    changed();
    return lastPick;
  };

  const setPicked = (id: string, picked: boolean) => {
    const rec = byId.get(id);
    if (!rec) return;
    rec.touched.picked = true;
    if (rec.photo.picked === picked) return;
    setPhoto(rec, { picked });
    if (!picked) unqueue(rec);
    else editRestoredPick(rec);
    persist(rec);
    refreshLikely();
  };

  const suggestedCount = () => suggestedPickCount(activeRecords().filter((rec) => rec.photo.stage !== 'unreadable' && !rec.copyOf).length);

  // ---------------------------------------------------------------- edit worker

  interface Waiting {
    /** The kind of job, so a lane holding only quick hand-overs ('adopt') counts as free for an export (exportLane). */
    cls: JobClass;
    resolve: (reply: EditReply) => void; reject: (error: Error) => void; onStarted: (waitedMs?: number) => void; onProgress?: (progress: number) => void;
    onTile?: (tile: Extract<EditReply, { type: 'tile-part' }>) => void;
  }
  /** `helpers`: tone helpers the page started for this lane where the lane cannot start its own (the app shells). */
  interface LaneState { worker: Worker | null; waiting: Map<number, Waiting>; helpers?: Worker[] }
  const lanes: Record<Lane, LaneState> = { foreground: { worker: null, waiting: new Map() }, background: { worker: null, waiting: new Map() } };
  /** The tone helpers each lane was last told to use (a 'threads' message), so a lane is told again only when it changes. */
  const sentHelpers: Partial<Record<Lane, number>> = {};
  /** Each lane's tone helpers from the core budget: the rendering lane's, and the background lane's only while exporting. */
  /** Something on screen is being rendered (a photo in Edit, edits queued, or a render in the foreground lane). */
  const rendering = () => focusId !== null || editQueue.length > 0 || lanes.foreground.waiting.size > 0;
  /**
   * The background lane is at work: an export, or an analyse for the pick queue ("Editing your best"). Either runs the own
   * denoise's tiles on that lane's helpers, so it takes its share of them (toneHelpersFor), not one core.
   */
  const backgroundBusy = () => exportStops.size > 0 || lanes.background.waiting.size > 0;
  const helpersFor = (lane: Lane) => toneHelpersFor(budget, lane, backgroundBusy(), rendering());
  const sendHelpers = (lane: Lane) => {
    const worker = lanes[lane].worker;
    const toneHelpers = helpersFor(lane);
    if (!worker || sentHelpers[lane] === toneHelpers) return;
    sentHelpers[lane] = toneHelpers;
    worker.postMessage({ type: 'threads', toneHelpers } satisfies ThreadsJob);
  };
  /** Full develops started (RAW sensor decodes or picture decodes for an edit), for the speed spec's double-develop check. */
  let developCount = 0;

  const failLane = (lane: Lane, key: string) => {
    const state = lanes[lane];
    state.worker?.terminate();
    state.worker = null;
    for (const helper of state.helpers ?? []) helper.terminate();
    state.helpers = undefined;
    const waiting = [...state.waiting.values()];
    state.waiting.clear();
    for (const wait of waiting) wait.reject(new Error(key));
    // Its working copies are gone: photos already reviewed are developed again on their next change.
    // A detail stage already made lived in that worker: gone. One being made says why it stopped (openDetail).
    if (lane === 'foreground' && detail?.state === 'ready') dropDetail();
  };

  /**
   * The Rust edit stage for the edit workers' working copies (src/providers/editStage.ts): the desktop app's command on
   * every core, behind the 'rust-stage' flag (off by default). Read once, when the engine starts.
   */
  const nativeStageOn = hasNativeRaw() && rustStageEnabled();
  /** A worker's `NativeStageAsk`, answered with the staged samples or a plain error (the worker then stages in TypeScript). */
  const answerNativeStage = async (worker: Worker, ask: NativeStageAsk) => {
    const startedAt = now();
    let answer: NativeStageAnswer;
    try {
      const staged = await editStageRust({ width: ask.width, height: ask.height, data: new Uint16Array(ask.buffer) }, ask.recipe, ask.lens);
      // The decoder's layout keeps an 8-byte header in front of the samples: hand over the samples alone.
      const whole = staged.data.byteOffset === 0 && staged.data.byteLength === staged.data.buffer.byteLength;
      const buffer = (whole ? staged.data : staged.data.slice()).buffer as ArrayBuffer;
      answer = { type: 'native-staged', ask: ask.ask, buffer, width: staged.width, height: staged.height };
    } catch (error) {
      answer = { type: 'native-staged', ask: ask.ask, error: keyOf(error, 'The edit could not be made.') };
    }
    // Which engine made the stage, and how long it took (the TypeScript stage is the fallback on an error).
    measureSince('v3:stage', startedAt, { engine: answer.buffer ? 'rust-native' : 'typescript', width: ask.width, height: ask.height, error: answer.error ?? null });
    worker.postMessage(answer, answer.buffer ? [answer.buffer] : []);
  };

  const ensureLane = (lane: Lane): Worker => {
    const state = lanes[lane];
    if (state.worker) return state.worker;
    const worker = new Worker(new URL('./editWorker.ts', import.meta.url), { type: 'module', name: `inflight-v3-${lane}` });
    const nested = canNestWorkers();
    worker.postMessage({ type: 'host', nestedWorkers: nested, nativeStage: nativeStageOn } satisfies EditHostMessage);
    // The app shells: a worker cannot start workers there, so the page starts this lane's tone helpers (at most
    // MAX_TONE_HELPERS; the core budget says how many it uses, 'threads') and hands it a port to each. Without them the
    // lane's own denoise and tone pass run on one thread.
    if (!nested) {
      const helpers: Worker[] = [];
      const ports: MessagePort[] = [];
      try {
        for (let i = 0; i < MAX_TONE_HELPERS; i += 1) {
          const helper = new Worker(new URL('./toneWorker.ts', import.meta.url), { type: 'module', name: `inflight-v3-${lane}-tone` });
          const channel = new MessageChannel();
          helper.postMessage({ port: channel.port1 }, [channel.port1]);
          helpers.push(helper);
          ports.push(channel.port2);
        }
      } catch { /* fewer helpers: the lane does the rest itself */ }
      state.helpers = helpers;
      if (ports.length) worker.postMessage({ type: 'helper-ports', ports } satisfies EditHelperPorts, ports);
    }
    worker.onmessage = (event: MessageEvent<EditReply | NativeStageAsk>) => {
      if (event.data.type === 'native-stage') { void answerNativeStage(worker, event.data); return; }
      const reply = event.data;
      const wait = state.waiting.get(reply.job);
      if (reply.type === 'tile-part') {
        if (wait?.onTile) wait.onTile(reply);
        else closeBitmap(reply.bitmap);
        return;
      }
      if (!wait) {
        if (reply.type === 'tiles') for (const tile of reply.tiles) closeBitmap(tile.bitmap);
        return;
      }
      if (reply.type === 'started') { wait.onStarted(reply.waitedMs); return; }
      if (reply.type === 'progress') { wait.onProgress?.(reply.progress); return; }
      state.waiting.delete(reply.job);
      syncLanes();
      if (reply.type === 'error') wait.reject(new Error(reply.message));
      else wait.resolve(reply);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      if (state.worker === worker) failLane(lane, 'msgEditFailed');
    };
    state.worker = worker;
    sentHelpers[lane] = undefined;
    sendHelpers(lane);
    return worker;
  };

  let lutsRead = false;
  const lutsSent = new WeakMap<Worker, Set<string>>();
  const sendLut = (worker: Worker, id: string | undefined) => {
    const lut = id ? lutById(id) : undefined;
    if (!lut) return;
    const sent = lutsSent.get(worker) ?? new Set<string>();
    lutsSent.set(worker, sent);
    if (sent.has(lut.id)) return;
    sent.add(lut.id);
    worker.postMessage({ type: 'lut', lut } satisfies LutMessage);
  };

  const askEdit = (
    lane: Lane, job: Exclude<EditJob, { type: 'forget' }>, transfer: Transferable[], timeoutMs: number, onProgress?: (progress: number) => void,
    onTile?: Waiting['onTile'],
  ): Promise<EditReply> => {
    if (disposed) return Promise.reject(new Error('msgEditFailed'));
    // A recipe's .cube LUT (by reference): read the kept tables once, then hand the table to this worker before the job.
    const lutId = 'recipe' in job ? job.recipe?.lut?.id : undefined;
    if (lutId && !lutById(lutId) && !lutsRead) {
      lutsRead = true;
      return loadStoredLuts().then(() => askEdit(lane, job, transfer, timeoutMs, onProgress, onTile));
    }
    const worker = ensureLane(lane);
    sendLut(worker, lutId);
    const state = lanes[lane];
    const cls: JobClass = job.type;
    return new Promise<EditReply>((resolve, reject) => {
      // The time limit starts when the worker begins this job, never while it only waits behind a long export or
      // analyse. A job that has started and stalls blocks every later one in the worker's queue: start afresh.
      let timer: ReturnType<typeof setTimeout> | null = null;
      const done = () => { if (timer) { clearTimeout(timer); timer = null; } };
      state.waiting.set(job.job, {
        cls,
        resolve: (value) => { done(); resolve(value); },
        reject: (error) => { done(); reject(error); },
        onStarted: (waitedMs) => {
          if (waitedMs !== undefined) mark('v3:queue-wait', { lane, cls, waitedMs: Math.round(waitedMs) });
          if (timer) return;
          timer = setTimeout(() => {
            timer = null;
            if (state.waiting.has(job.job) && state.worker === worker) failLane(lane, 'msgEditTimedOut');
          }, timeoutMs);
        },
        onProgress,
        onTile,
      });
      syncLanes();
      worker.postMessage(job, transfer);
    });
  };

  /** The lane for one export file: the idle one when the background lane is busy with the pick queue (exportLaneFor). */
  const exportLane = (): Lane => exportLaneFor(
    [...lanes.foreground.waiting.values()].map((wait) => wait.cls), [...lanes.background.waiting.values()].map((wait) => wait.cls),
  );

  // ---------------------------------------------------------------- the one-at-a-time lock for full-size pictures

  // Served by class, then arrival (heavyLock.ts): 100%, then the photo on screen, export files, background edits, and
  // last the sensor measure of a RAW with no preview. A running job is never pre-empted.
  const heavy = createHeavyLock();
  const runHeavy = <T>(cls: HeavyRank, work: () => Promise<T>): Promise<T> => heavy.run(cls, work);

  /** Take the lock and keep it until the returned release is called (the 100% detail stage lives that long). */
  const holdHeavy = (): Promise<() => void> => heavy.hold(HEAVY.detail);

  // ---------------------------------------------------------------- the drag pause (scheduler.ts)

  // New background work waits while a slider is held and for 1 s after the last one (startWait, by the edit pump).
  let drag = idleDrag();

  /**
   * This screen in device pixels (screen size × devicePixelRatio), or null where there is none (tests, a worker). The
   * edit's working copy and the choice of half develop follow it, so the photo at Fit is never enlarged (rawSource.ts).
   */
  const screenDevicePixels = (): PixelSize | null => {
    if (typeof window === 'undefined' || typeof screen === 'undefined') return null;
    const dpr = Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const width = Math.round(screen.width * dpr), height = Math.round(screen.height * dpr);
    return width > 0 && height > 0 ? { width, height } : null;
  };

  /** The full-size picture for an edit or an export, and whether it came from the sensor; timed as 'v3:develop'. */
  const openSource = async (rec: Rec, forExport: boolean, pinned?: { recoveryEv: number | undefined }) => {
    const startedAt = now();
    try {
      return await developSource(rec, forExport, pinned);
    } finally {
      measureSince('v3:develop', startedAt, { id: rec.id, forExport });
    }
  };

  /**
   * The picture for an edit or an export, whether it came from the sensor, and the developed original's size when the
   * picture is a smaller develop (`pixels`; absent: the worker reads it from the picture). A RAW edit opens the half-size
   * develop (fast; the working copy is 2560 px either way, rawSource.ts); a RAW export always opens the full develop.
   */
  /**
   * The default half develop and its camera look for the last few RAWs opened in the browser (about 70 MB each on a Z 8):
   * a half-size recovery is then made from them with one develop instead of two (developService.ts `recoverySeed`).
   * Let go once the analysis finds nothing blown (afterDevelop), and never more than RECOVERY_SEEDS at once.
   */
  const recoverySeeds = new Map<string, RecoverySeed>();
  /** How long the last recovery re-develop took here, for the progress bar's estimate (the seconds shown are real). */
  let expectedRecoveryMs = develop.route() === 'native' ? 8_000 : 20_000;
  const RECOVERY_SEEDS = 2;
  const keepSeed = (id: string, seed: RecoverySeed) => {
    recoverySeeds.delete(id);
    recoverySeeds.set(id, seed);
    while (recoverySeeds.size > RECOVERY_SEEDS) recoverySeeds.delete(recoverySeeds.keys().next().value as string);
  };

  /** A pre-warmed half-size recovery for this photo at this offset, taken (used once). */
  const takePrewarmedRecovery = async (id: string, ev: number): Promise<HalfDeveloped | null> => {
    const kept = prewarmedRecovery.get(id);
    if (!kept || kept.ev !== ev) return null;
    prewarmedRecovery.delete(id);
    const half = await kept.half;
    mark('v3:recovery-prewarmed', { id, ev, used: !!half });
    return half;
  };

  const developSource = async (rec: Rec, forExport: boolean, pinned?: { recoveryEv: number | undefined }): Promise<{ source: EditSource; transfer: Transferable[]; fromSensor: boolean; message: string | null; pixels?: PixelSize; recoveryEv?: number }> => {
    developCount += 1;
    mark('v3:develop', { id: rec.id, count: developCount, forExport, route: develop.route() });
    // A RAW export on desktop: the app develops the linked original from disk itself, so the RAW is neither read into this
    // page nor sent back across the bridge (about a second and 60 MB for a Z 8 photo). Same develop, same picture.
    const linked = isLinked(rec.file) ? rec.file : null;
    // Highlights brought back (the recipe's develop input, highlightRecovery.ts): the edit, the 100% view and the export all
    // develop with it (natively in the apps, WebAssembly in the browser); a linked original is developed from disk with it.
    const recoveryEv = pinned ? pinned.recoveryEv : detailDevelopEv(rec, currentRecipe(rec));
    const atDisk = forExport && rec.kind === 'raw' && canDevelopRaw && develop.route() === 'native'
      && (recoveryEv === undefined ? linked?.developFullNative : linked?.developRecoveryNative) ? linked : null;
    // (An empty stand-in then: an export only takes the full develop, and never falls back to the embedded preview.)
    const file = atDisk ? new File([], rec.file.name) : await bytesOf(rec);
    if (rec.kind === 'raw') {
      if (canDevelopRaw) {
        try {
          // The limit counts from when the decoder starts this file, longer for a larger file (developTimeoutMs); a develop
          // that runs past it is stopped, so the next file gets a fresh decoder rather than waiting behind it.
          const timedOut = (error: unknown): never => { throw error instanceof RawDevelopTimedOut ? new Error('msgDevelopTimedOut') : error; };
          // Edits take the half-size develop on desktop too (native, every core: a quarter of the full develop's work and
          // bridge traffic); exports and the 100% view keep the full develop.
          // Desktop: when the native develop fails, the same file is developed once with WebAssembly (developService.ts),
          // and the photo says so. Still the sensor's own data, so still fromSensor.
          let portable = false;
          const onFallback = (nativeError: unknown) => { portable = true; mark('v3:develop-fallback', { id: rec.id, why: keyOf(nativeError, 'native develop failed') }); };
          // With the highlights brought back, the pipeline's half develop (the default one) is not used.
          const fromDisk = atDisk ? (recoveryEv === undefined ? (signal?: AbortSignal) => atDisk.developFullNative!(signal) : (signal?: AbortSignal) => atDisk.developRecoveryNative!(recoveryEv, signal)) : null;
          const opened = await developRawFor(forExport, {
            full: () => (atDisk && fromDisk
              ? develop.developFullFrom(fromDisk, () => atDisk.read(), { timeoutMs: developTimeoutMs(atDisk.size), onFallback, recoveryEv })
              : develop.developFull(file, { timeoutMs: developTimeoutMs(file.size), onFallback, recoveryEv, priority: forExport ? 'export' : 'view' })).catch(timedOut),
            // The pipeline's half develop of this pick when it made one (or is making it); else the edit's own.
            half: async () => (recoveryEv === undefined ? await developedAhead(rec.id, file.size) : await takePrewarmedRecovery(rec.id, recoveryEv))
              ?? develop.developHalf(file, { timeoutMs: developTimeoutMs(file.size), onFallback, recoveryEv, priority: forExport ? 'export' : 'view', ...(recoveryEv !== undefined && recoverySeeds.has(rec.id) ? { recoverySeed: recoverySeeds.get(rec.id) } : {}) }).catch(timedOut),
          }, rec.fullPixels, forExport ? null : screenDevicePixels());
          // A default half develop with its frame settings (its camera look): kept (copied, as the picture is handed to the
          // edit worker) for a recovery.
          if (recoveryEv === undefined && opened.develop === 'half' && opened.settings) keepSeed(rec.id, { picture: opened.buffer.slice(0), settings: opened.settings.slice(0) });
          if (opened.pixels) rec.fullPixels = opened.pixels;
          if (opened.settings) rec.frameSettings = opened.settings;
          const { buffer } = opened;
          return {
            source: { buffer }, transfer: [buffer], fromSensor: true, message: portable ? 'msgDevelopedPortable' : null,
            ...(opened.develop === 'half' && opened.pixels ? { pixels: opened.pixels } : {}), ...(recoveryEv !== undefined ? { recoveryEv } : {}),
          };
        } catch (error) {
          // An export is never made from the camera's embedded preview: it says the RAW could not be developed.
          if (forExport) throw new Error(keyOf(error, '') === 'msgDevelopTimedOut' ? 'msgDevelopTimedOut' : 'msgExportRawFailed');
        }
      } else if (forExport) {
        throw new Error('msgExportNeedsRawDecoder');
      }
      // Review only: the camera's embedded JPEG, said plainly (fromSensor false).
      const preview = await extractRawPreview(file).catch(() => null);
      if (!preview) throw new Error('msgRawDevelopFailed');
      return { source: { picture: preview }, transfer: [], fromSensor: false, message: 'msgEditingPreviewNotRaw' };
    }
    if (rec.kind === 'heic') {
      try {
        return { source: { picture: await decodeHeifForDisplay(file) }, transfer: [], fromSensor: false, message: null };
      } catch {
        throw new Error('problemHeicNotSupported');
      }
    }
    return { source: { picture: file }, transfer: [], fromSensor: false, message: null };
  };

  // ---------------------------------------------------------------- editing

  const editQueue: string[] = [];
  let pumping = false;

  const unqueue = (rec: Rec) => {
    const at = editQueue.indexOf(rec.id);
    if (at >= 0) editQueue.splice(at, 1);
    const edit = rec.photo.edit;
    if (edit.status === 'queued') {
      const shown = edit.auto?.verdict === 'left-as-shot' ? 'left-as-shot' : 'ready';
      setEdit(rec, { status: edit.afterUrl ? shown : 'none', progress: 0 });
    }
  };

  /** Set aside by the person, and nobody needs its edit now: not on screen, asked for now, or wanted by a save. */
  const setAside = (rec: Rec) => rec.photo.decision === 'reject' && rec.id !== focusId && !rec.urgent && !rec.exportWanted;

  /** Which lane analyses this photo: the foreground for the photo on screen or one asked for now, else the background. */
  const analyseLane = (rec: Rec): Lane => (rec.urgent || rec.id === focusId ? 'foreground' : 'background');

  /**
   * `inPlace`: a re-develop for highlights brought back or let go (redevelopInPlace). The photo stays ready and editable on
   * the develop it has, says what is happening (`brightDetail`), and the new develop is swapped in when it is analysed; if
   * it fails, the photo keeps the develop it had and says so.
   *
   * `letGo`: lets this photo's full-size slot go early, once the edit worker has made its working copy and let the
   * full-size picture go (its 'subject' step, progress 0.3): the next pick's develop then runs beside this one's analyse.
   */
  const editOne = async (rec: Rec, inPlace = false, letGo?: () => void) => {
    if (!live(rec)) return;
    const lane: Lane = inPlace ? 'foreground' : analyseLane(rec);
    const askedNow = rec.urgent;
    rec.urgent = false;
    const wasRaw = rec.kind === 'raw';
    const startedAt = now();
    const failInPlace = () => {
      rec.recoveryAskedAt = undefined;
      if (live(rec)) setEdit(rec, { brightDetail: null, message: 'msgBrightDetailFailed' });
    };
    if (inPlace) setEdit(rec, { brightDetail: { startedAt, expectedMs: expectedRecoveryMs }, message: null });
    else setEdit(rec, { status: wasRaw ? 'developing' : 'editing', progress: 0, message: null });
    let opened;
    // A kept full-detail stage keeps no unstaged copy beside this develop (at most two full-size pictures at once).
    trimDetailForRoom();
    const developAt = now();
    try {
      opened = await openSource(rec, false);
    } catch (error) {
      if (inPlace) { failInPlace(); return; }
      if (live(rec)) setEdit(rec, { status: 'failed', progress: 0, message: keyOf(error, 'msgRawDevelopFailed') });
      return;
    }
    if (!live(rec)) return;
    // Set aside while it was developing: the edit is let go here (no analyse of a photo the person has put aside), unless
    // it is on screen or a save needs it. Its develop could not be stopped once started; it is not kept.
    if (setAside(rec) && !askedNow && !inPlace) {
      mark('v3:edit-let-go', { id: rec.id, why: 'set-aside' });
      const shown = rec.photo.edit.auto?.verdict === 'left-as-shot' ? 'left-as-shot' : 'ready';
      setEdit(rec, { status: rec.photo.edit.afterUrl ? shown : 'none', progress: 0 });
      return;
    }
    if (!inPlace) setEdit(rec, { status: 'editing', progress: 0.2, timing: { ...rec.photo.edit.timing, developMs: now() - developAt } });
    const job = (nextJob += 1);
    const base: EditStep | null = rec.history?.present
      ?? (rec.restoredRecipe ? { recipe: rec.restoredRecipe, strength: rec.strength, manual: rec.restoredManual, off: rec.restoredOff, framing: rec.restoredFraming } : null);
    const outlineAt = now();
    await waitForOutline(rec.id);
    // Held with the full-size slot: reported so a slow phone's walkthrough shows whether it ever matters.
    measureSince('v3:outline-wait', outlineAt, { id: rec.id, lane });
    if (!live(rec)) return;
    // The hand route opens a photo as shot (Strength 0): Auto is measured, ready behind the Auto button, never applied unasked.
    // A pick with no route of its own yet takes the remembered setting now, and keeps it.
    if (rec.byHand === null) setRoute(rec, !autoByDefault);
    const startStrength = base?.strength ?? (rec.byHand && !rec.autoAsked ? 0 : 1);
    let reply: EditReply;
    const analyseAt = now();
    try {
      reply = await askEdit(lane, {
        type: 'analyse', job, id: rec.id, source: opened.source, iso: rec.photo.exif.iso, focusBox: rec.photo.exif.focusBox ?? null,
        recipe: base?.recipe ?? null, strength: startStrength, ...(lane === 'background' ? { handOver: true } : {}),
        ...(opened.pixels !== undefined ? { pixels: opened.pixels } : {}),
        ...(screenDevicePixels() ? { screen: screenDevicePixels()! } : {}),
        outline: outlineFor(rec.id), detectorBox: detectorBoxOf(rec),
      }, opened.transfer, ANALYSE_TIMEOUT_MS, (progress) => {
        // The worker has its working copy and has let the full-size picture go (editWorker.ts, step 'subject'); the page
        // handed its copy over. No full-size picture of this photo is alive now, so its slot can serve the next develop.
        if (progress >= WORKING_COPY_MADE) letGo?.();
        if (live(rec) && !inPlace) setEdit(rec, { progress: 0.2 + 0.8 * progress });
      });
    } catch (error) {
      if (inPlace) { failInPlace(); return; }
      if (live(rec)) setEdit(rec, { status: 'failed', progress: 0, message: keyOf(error, 'msgEditFailed') });
      return;
    } finally {
      measureSince('v3:analyse', analyseAt, { id: rec.id, lane });
    }
    const analyseMs = now() - analyseAt;
    if (reply.type !== 'analysed') {
      if (inPlace) { failInPlace(); return; }
      if (live(rec)) setEdit(rec, { status: 'failed', progress: 0, message: 'msgEditFailed' });
      return;
    }
    if (inPlace) expectedRecoveryMs = Math.round(now() - startedAt);
    if (!live(rec)) { closeBitmap(reply.bitmap); return; }
    // The background lane hands its working copy (and the denoised stage) to the foreground lane: never developed twice.
    if (reply.working) {
      const w = reply.working;
      void askEdit('foreground', {
        type: 'adopt', job: (nextJob += 1), id: rec.id, buffer: w.buffer, width: w.width, height: w.height, ...(w.stage ? { stage: w.stage } : {}),
      }, [w.buffer, ...(w.stage ? [w.stage.buffer] : [])], RENDER_TIMEOUT_MS).catch(() => undefined);
    }
    const old = rec.photo.edit;
    revoke(old.beforeUrl); revoke(old.afterUrl); revoke(old.maskUrl);
    if (!rec.history) {
      rec.history = new UndoHistory<EditStep>({
        recipe: reply.recipe, strength: startStrength, manual: base?.manual, ...(base?.off?.length ? { off: base.off } : {}),
        ...(base?.framing ? { framing: base.framing } : {}),
      });
    }
    rec.strength = rec.history.present.strength;
    rec.restoredRecipe = null;
    rec.restoredManual = undefined;
    rec.restoredOff = undefined;
    rec.restoredFraming = null;
    rec.developedEv = opened.recoveryEv;
    // Auto's suggestion to bring the highlights back, once measured, stays part of Auto's recipe after re-analyses
    // (which measure the recovered develop, so would not suggest it again).
    const auto: V3AutoResult = rec.recoverySuggested !== undefined ? { ...reply.auto, recipe: withRecovery(reply.auto.recipe, rec.recoverySuggested) } : reply.auto;
    if (reply.bitmap) { closeBitmap(rec.exact); rec.exact = reply.bitmap; rec.exactSeq += 1; exactShown(rec); }
    setEdit(rec, {
      status: auto.verdict === 'left-as-shot' ? 'left-as-shot' : 'ready', progress: 1, auto, recipe: rec.history.present.recipe, strength: rec.strength,
      beforeUrl: urlFor(reply.before), afterUrl: urlFor(reply.after), maskUrl: reply.mask ? urlFor(reply.mask) : null,
      fromSensor: opened.fromSensor, pixels: reply.pixels, message: opened.message,
      // Exact only with the exact picture: the background lane sends a JPEG alone, which is a Preview until upgraded.
      renderState: reply.bitmap ? 'exact' : 'preview', exactAt: reply.bitmap ? now() : null, exactSeq: rec.exactSeq,
      autoParts: partsState(auto.recipe, rec.history.present.off), framing: rec.history.present.framing ?? null,
      timing: { ...rec.photo.edit.timing, analyseMs }, brightDetail: null,
    });
    persist(rec);
    // Kept as each pick finishes, not on close: a crash or a forced close never loses a prepared pick.
    void store.flush();
    // A change made while it was developing: show it now.
    if (JSON.stringify(rec.history.present.recipe) !== JSON.stringify(reply.recipe)) scheduleRender(rec);
    else if (rec.id === focusId) upgradeToExact(rec); // opened while the background lane had it
    // Auto asked for while it was being prepared as shot (the Auto button, or "Auto edit all"): applied now, one Undo step.
    if (rec.autoAsked) { rec.autoAsked = false; if (startStrength < 1) autoEdit(rec.id); }
    // A fresh analysis: any earlier late outline belongs to the old one. One that is in now but was not in time is used.
    rec.subjects = undefined;
    rec.outlineAsked = false;
    void lateOutline(rec);
    afterDevelop(rec, opened.fromSensor, auto.whiteShare);
  };

  // ---------------------------------------------------------------- highlights back (src/core/highlightRecovery.ts)

  /** After an analysis: say how long bringing the highlights back took, follow a recipe that changed meanwhile, and ask for the offset once. */
  const afterDevelop = (rec: Rec, fromSensor: boolean, whiteShare: number | undefined) => {
    // From the step that brought the highlights back (or let them go) to its develop analysed: 'v3:highlights-back'.
    if (rec.recoveryAskedAt !== undefined && recoveryEvOf(currentRecipe(rec)) === rec.developedEv) {
      measureSince(rec.developedEv !== undefined ? 'v3:highlights-back' : 'v3:highlights-default', rec.recoveryAskedAt, { id: rec.id, ev: rec.developedEv ?? 0 });
      rec.recoveryAskedAt = undefined;
    }
    if (recoveryEvOf(currentRecipe(rec)) !== rec.developedEv) scheduleRedevelop(rec);
    // Nothing blown here: no recovery will be asked for, so its kept default develop is let go.
    if (rec.developedEv === undefined && (whiteShare ?? 0) < RECOVERY_ANY_WHITE) recoverySeeds.delete(rec.id);
    if (rec.kind === 'raw' && fromSensor && rec.recoveryOffset === undefined && (whiteShare ?? 0) >= RECOVERY_ANY_WHITE) void findRecoveryOffset(rec, whiteShare);
    // Pre-warm already read the offset: offered now, with no second read of the file.
    else if (rec.kind === 'raw' && fromSensor && typeof rec.recoveryOffset === 'number' && rec.recoverySuggested === undefined) offerRecovery(rec, whiteShare);
  };

  /**
   * The decoder's offset for this RAW, read once from the sensor data on the background worker. Auto then suggests the
   * recovery develop when enough of the photo is pure white, and applies it (one Undo step) when Auto is what the photo
   * shows; Highlights pulled down hard asks for it too (applyStep). Nothing changes when there is nothing to bring back.
   */
  const findRecoveryOffset = async (rec: Rec, whiteShare: number | undefined) => {
    rec.recoveryOffset = null; // asked: never twice at once
    let offset: number | null = null;
    try {
      offset = await develop.recoveryOffset(await bytesOf(rec));
    } catch {
      offset = null;
    }
    rec.recoveryOffset = typeof offset === 'number' && offset < 0 ? offset : null;
    mark('v3:recovery-offset', { id: rec.id, ev: rec.recoveryOffset, whiteShare });
    offerRecovery(rec, whiteShare);
  };

  /** With the offset known: Auto's suggestion, applied when Auto is what the photo shows; or the person's Highlights pull. */
  const offerRecovery = (rec: Rec, whiteShare: number | undefined) => {
    if (typeof rec.recoveryOffset !== 'number' || !live(rec) || !rec.history) return;
    const auto = rec.photo.edit.auto;
    if (auto && autoWantsRecovery(whiteShare)) {
      rec.recoverySuggested = rec.recoveryOffset;
      setEdit(rec, { auto: { ...auto, recipe: withRecovery(auto.recipe, rec.recoveryOffset) }, autoParts: partsState(withRecovery(auto.recipe, rec.recoveryOffset), rec.history.present.off) });
    }
    const present = rec.history.present;
    if (recoveryEvOf(present.recipe) !== undefined) return;
    const byAuto = rec.recoverySuggested !== undefined && present.strength > 0 && !present.off?.includes('highlights');
    if (byAuto || pulledForRecovery(present.recipe)) applyStep(rec, { ...present, recipe: withRecovery(present.recipe, rec.recoveryOffset) });
  };

  /** Develop again for a changed recovery, once the steps settle (a slider drag is many steps): the recipe and its Undo history are kept. */
  const scheduleRedevelop = (rec: Rec) => {
    if (rec.redevelopTimer) clearTimeout(rec.redevelopTimer);
    rec.recoveryAskedAt ??= now();
    rec.redevelopTimer = setTimeout(() => {
      rec.redevelopTimer = null;
      if (!live(rec) || recoveryEvOf(currentRecipe(rec)) === rec.developedEv) { rec.recoveryAskedAt = undefined; return; }
      const status = rec.photo.edit.status;
      if (status === 'queued' || status === 'developing' || status === 'editing' || rec.photo.edit.brightDetail) return; // afterDevelop follows it when that one lands
      mark('v3:recovery-develop', { id: rec.id, ev: recoveryEvOf(currentRecipe(rec)) ?? 0 });
      // Edit is never blocked: a photo that is ready keeps its develop on screen and editable while the new one is made.
      if ((status === 'ready' || status === 'left-as-shot') && rec.history) { void editOne(rec, true); return; }
      rec.urgent = true;
      queueEdit(rec, true);
    }, REDEVELOP_DELAY_MS);
  };

  /**
   * The pipeline's SAM 2.1 outline arrived after this photo was analysed with the classical subject (Edit waits only
   * OUTLINE_WAIT_MS for it; the browser encoder takes longer). The subject is found again from the kept working copy.
   * When the picture does not use the automatic subject, it simply becomes the subject Masks and Share use (nothing on
   * screen changes). When it does, the picture the person is judging is never changed unasked: Masks offers "Use it",
   * one Undo step (useBetterSubject). Masks painted by hand, and the person's own areas, are never replaced.
   */
  const lateOutline = async (rec: Rec) => {
    const auto = rec.photo.edit.auto;
    const status = rec.photo.edit.status;
    const outline = outlineFor(rec.id);
    if (!outline || !auto || rec.outlineAsked || auto.subject?.method === 'subject-outline' || (status !== 'ready' && status !== 'left-as-shot')) return;
    rec.outlineAsked = true;
    let reply: EditReply;
    try {
      reply = await askEdit('foreground', { type: 'outline', job: (nextJob += 1), id: rec.id, outline, focusBox: rec.photo.exif.focusBox ?? null, detectorBox: detectorBoxOf(rec) }, [], RENDER_TIMEOUT_MS);
    } catch {
      return;
    }
    if (reply.type !== 'outlined' || !reply.subject || !live(rec) || rec.photo.edit.auto !== auto) return;
    const subject = reply.subject;
    const better: V3AutoResult = { ...auto, subject, recipe: withAutoSubjectGrid(auto.recipe, subject.grid, subject.confidence) };
    const outlineMask = reply.mask ? urlFor(reply.mask) : null;
    const offered = usesAutoSubject(presentOf(rec).recipe);
    rec.subjects = { classical: auto, outline: better, classicalMask: rec.photo.edit.maskUrl, outlineMask, offered };
    if (offered) setEdit(rec, { betterSubject: true });
    else setEdit(rec, { auto: better, maskUrl: outlineMask ?? rec.photo.edit.maskUrl, betterSubject: false });
  };

  /** Masks' "Use it": the late SAM 2.1 subject replaces the classical one in Auto's subject masks, one Undo step. */
  const useBetterSubject = (id: string) => {
    const rec = byId.get(id);
    const pair = rec?.subjects;
    const subject = pair?.outline.subject;
    if (!rec || !pair?.offered || !subject) return;
    pair.offered = false;
    setEdit(rec, { auto: pair.outline, maskUrl: pair.outlineMask ?? rec.photo.edit.maskUrl, betterSubject: false });
    const present = presentOf(rec);
    applyStep(rec, {
      ...present, recipe: withAutoSubjectGrid(present.recipe, subject.grid, subject.confidence),
      ...(present.manual ? { manual: withAutoSubjectGrid(present.manual, subject.grid, subject.confidence) } : {}),
    });
  };

  /** After Undo or Redo: the automatic subject (and the offer) that matches the step now shown. */
  const syncSubject = (rec: Rec, step: EditStep) => {
    const pair = rec.subjects;
    const grid = pair ? autoSubjectGridOf(step.recipe) : null;
    if (!pair || !grid) return;
    if (grid === pair.outline.subject?.grid.data && rec.photo.edit.auto !== pair.outline) {
      pair.offered = false;
      setEdit(rec, { auto: pair.outline, maskUrl: pair.outlineMask ?? rec.photo.edit.maskUrl, betterSubject: false });
    } else if (grid === autoSubjectGridOf(pair.classical.recipe) && rec.photo.edit.auto !== pair.classical) {
      pair.offered = true;
      setEdit(rec, { auto: pair.classical, maskUrl: pair.classicalMask, betterSubject: true });
    }
  };

  const partsState = (auto: PhotoEdit, off: readonly V3AutoPart[] | undefined) => autoPartsIn(auto).map((part) => ({ part, on: !(off ?? []).includes(part) }));

  /** Drops queue entries no longer waiting for an edit, and gives the photo now at the head. */
  const editQueueHead = (): Rec | undefined => {
    for (;;) {
      const rec = byId.get(editQueue[0]);
      if (!editQueue.length || (rec && rec.photo.edit.status === 'queued')) return rec;
      editQueue.shift();
    }
  };

  /** Exports (and Share saves) running now. While any runs, background edits wait for them (startWait). */
  let exportsActive = 0;

  /**
   * The pump's class, read when the slot comes free: that of the photo then at the head of the queue (heavyLock.ts).
   * The photo on screen or one asked for now is class 1; a photo an export needs is edited as part of that export, class
   * 2, alongside its files; other work is a background edit, class 3. So "an export goes first" is the lock's own order,
   * not a second queue.
   */
  const pumpClass = (): HeavyClass => {
    const head = editQueueHead();
    if (!head) return HEAVY.backgroundEdit;
    if (head.id === focusId) return HEAVY.focusedEdit;
    if (head.exportWanted) return HEAVY.exportFile;
    return analyseLane(head) === 'foreground' ? HEAVY.focusedEdit : HEAVY.backgroundEdit;
  };

  /**
   * How long the photo at the head of the queue must wait before it may ask for the slot (0: it may start now). The photo
   * on screen, one asked for now and one an export needs start at once. New background work waits while a slider is held
   * (and a second after), while editing is paused, and while an export runs, so it cannot take the slot in the gap
   * between two export files.
   */
  const startWait = (rec: Rec): number => {
    if (rec.exportWanted || analyseLane(rec) === 'foreground') return 0;
    const gate = backgroundMayStart(drag, now());
    if (!gate.ok) return Math.max(50, gate.waitMs);
    if (editPaused) return 250;
    if (exportsActive > 0) return 100;
    // Prepare the visible detail first. Once ready, a measured multi-slot pool may continue batch work beside it;
    // the heavy lock still accounts for the retained detail stage. A one-slot device keeps its existing pause.
    if (detailLooked()) return 250;
    // The photo on screen goes first (#2064): the batch waits while its new picture is on its way, bounded by
    // FOCUS_YIELD_MAX_MS from when this photo first asked, so a render that never lands cannot stop the batch.
    const focus = focusId && focusId !== rec.id ? byId.get(focusId)?.photo.edit ?? null : null;
    const asked = focusYieldSince.get(rec.id) ?? now();
    if (yieldToFocus(focus, now() - asked)) { focusYieldSince.set(rec.id, asked); return 100; }
    focusYieldSince.delete(rec.id);
    return 0;
  };
  /** When each background photo first waited for the photo on screen (startWait), for the bounded yield. */
  const focusYieldSince = new Map<string, number>();

  const settledEdit = (rec: Rec) => ['ready', 'left-as-shot', 'failed'].includes(rec.photo.edit.status);

  /** Edit a photo an export needs, ahead of the edit queue, and wait for it (or for the export to be stopped). */
  const developForExport = async (rec: Rec, signal?: AbortSignal): Promise<void> => {
    if (!editable(rec) || settledEdit(rec)) return;
    rec.exportWanted = true;
    try {
      if (rec.photo.edit.status === 'none' || rec.photo.edit.status === 'queued') { rec.urgent = true; queueEdit(rec, true); }
      while (!disposed && !signal?.aborted && live(rec) && !settledEdit(rec)) await new Promise((resolve) => setTimeout(resolve, 100));
    } finally {
      rec.exportWanted = false;
    }
  };

  const prepareForExport = async (id: string, signal?: AbortSignal): Promise<V3Photo | null> => {
    const rec = byId.get(id);
    if (!rec) return null;
    await developForExport(rec, signal);
    return byId.get(id)?.photo ?? null;
  };

  /** Wakes the edit pump while it waits for the running pick (a photo was put in front of the queue). */
  let wakePump: (() => void) | null = null;
  const pumpEdits = async () => {
    if (pumping) return;
    pumping = true;
    try {
      // Let the task that queued the work finish first. "Edit N picks" queues the picks and then opens Edit, which puts
      // the first pick on screen (setFocus). A free slot is granted at once, so without this the first pick would start
      // in the background lane before it is on screen, and its exact picture would never be drawn.
      await new Promise((resolve) => setTimeout(resolve, 0));
      while (editQueueHead() && !disposed) {
        // Background work waits its turn (startWait); the head is read again each time, so a photo put on screen or one an
        // export needs is not stuck behind it.
        const wait = startWait(editQueueHead()!);
        if (wait > 0) { await new Promise((resolve) => setTimeout(resolve, wait)); continue; }
        // The head is taken only once a slot is granted, so a photo put on screen while the pump waits runs next. With
        // more than one slot (the develop pool), the pump starts the next photo as soon as a slot is granted rather than
        // when this one has finished: each runs on its own decoder worker and lets its slot go when it settles.
        const release = await heavy.hold(pumpClass);
        const rec = editQueueHead();
        // The head may have changed while waiting: new background work still waits its turn (back round the loop).
        if (!rec || startWait(rec) > 0) { release(); continue; }
        editQueue.shift();
        started(rec);
        // The slot comes free when this photo's full-size picture is gone (its working copy made, `letGo`), or when it
        // settles: the next pick's develop then runs beside this one's analyse instead of after it.
        let freed!: () => void;
        const slotFree = new Promise<void>((resolve) => { freed = resolve; });
        const letGo = () => { release(); freed(); };
        const run = editOne(rec, false, letGo).catch(() => undefined).finally(letGo);
        // One slot: wait until it is free again before the next head is read, or until the photo on screen comes to the
        // head of the queue: it then takes the slot kept for it (workPriority.ts foregroundReserve) without waiting here.
        if (heavy.slots() <= 1) await Promise.race([run, slotFree, new Promise<void>((resolve) => { wakePump = resolve; })]);
        wakePump = null;
      }
    } finally {
      pumping = false;
    }
  };

  /** It has the full-size lock: the wait since it was queued (the drag pause, the queue and the lock) is 'v3:lock-wait'. */
  const started = (rec: Rec) => {
    const startedAt = now();
    const queuedAt = rec.photo.edit.timing?.queuedAt ?? startedAt;
    measureSince('v3:lock-wait', queuedAt, { id: rec.id, lockWaitMs: Math.round(startedAt - queuedAt) });
    setEdit(rec, { timing: { queuedAt, startedAt } });
  };

  const queueEdit = (rec: Rec, front: boolean) => {
    const at = editQueue.indexOf(rec.id);
    if (at >= 0) editQueue.splice(at, 1);
    if (front) editQueue.unshift(rec.id); else editQueue.push(rec.id);
    // Background work on a pick is always part of "Editing your best", so Jobs can pause and stop it (joinEditJob).
    if (!front && rec.photo.picked && !rec.urgent) joinEditJob([rec.id]);
    if (rec.photo.edit.status !== 'queued') setEdit(rec, { status: 'queued', progress: 0, message: null, timing: { queuedAt: now() } });
    syncLanes();
    // A photo put in front (on screen, asked for now, or wanted by a save) is not held behind the pick running now: the
    // pump looks at the head again and the lock re-reads its class (the photo on screen may take the reserved slot).
    if (front) { wakePump?.(); heavy.nudge(); }
    void pumpEdits();
  };

  const editable = (rec: Rec) => included(rec) && rec.photo.stage !== 'unreadable' && rec.photo.kind !== 'unsupported';
  const waitingForEdit = (rec: Rec) => rec.photo.edit.status === 'none' || rec.photo.edit.status === 'failed';

  /**
   * The remembered Choose setting "Auto edit all" (setEditRoute at start, and each "Edit my best"): how a pick with no
   * route of its own is prepared when it is first opened. Each pick then keeps its own route (Rec.byHand), across reloads.
   */
  let autoByDefault = true;

  const setRoute = (rec: Rec, hand: boolean) => {
    if (rec.byHand === hand) return;
    rec.byHand = hand;
    setEdit(rec, { byHand: hand });
    persist(rec);
  };

  /** Opened as shot and not touched since: Strength 0, no hand changes, no part switched off (a Reset is a choice). */
  const openedAsShot = (rec: Rec) => {
    const step = presentOf(rec);
    return step.strength === 0 && !Object.keys(step.manual ?? {}).length && !step.off?.length;
  };

  const preparing = (rec: Rec) => rec.photo.edit.status === 'developing' || rec.photo.edit.status === 'editing';

  /**
   * End a running "Editing your best" job with only the photos it finished (its receipt counts those); a job that
   * finished none is let go without a receipt. Its waiting photos are the next job's.
   */
  const endEditJobAsItStands = (job: V3Job) => {
    const follow = jobPhotos.get(job.id);
    const settled = (follow?.ids ?? []).map((pid) => byId.get(pid)?.photo).filter((p): p is V3Photo => !!p && SETTLED_EDIT.has(p.edit.status));
    if (editJobId === job.id) editJobId = null;
    if (!settled.length) { jobs.delete(job.id); jobPhotos.delete(job.id); changed(); return; }
    jobPhotos.set(job.id, { ids: settled.map((p) => p.id), admitted: true });
    putJob(editReceipt({ ...job, total: settled.length }, settled, Date.now()));
  };

  /**
   * Background editing of picks is always an "Editing your best" job with an id, so Jobs can offer Pause and Stop for
   * it (owner, 2 Dec: "can't pause or quit the job"). Picks queued without one (a reopened project's picks drawn again)
   * join the running job, or start one. Before this, such work showed in Jobs only as a job worked out from the photos,
   * which has no engine id and so no Pause or Stop.
   */
  const joinEditJob = (ids: readonly string[]) => {
    if (!ids.length) return;
    let job = editJobId ? jobs.get(editJobId) : undefined;
    if (!job || isFinished(job)) {
      const jobId = `j${(nextJobId += 1)}`;
      editJobId = jobId;
      editPaused = false;
      job = newJob(jobId, 'edit-best', null, 0, Date.now());
      jobs.set(jobId, job);
      jobPhotos.set(jobId, { ids: [], admitted: true });
    }
    const follow = jobPhotos.get(job.id) ?? { ids: [], admitted: true };
    for (const id of ids) if (!follow.ids.includes(id)) follow.ids.push(id);
    jobPhotos.set(job.id, follow);
    jobs.set(job.id, { ...job, total: follow.ids.length });
    changed();
  };

  /**
   * Edit by hand: the batch stops after the photo it is on (its receipt says it was stopped and counts only what was
   * really edited), and nothing else waits in the background. Each pick not prepared yet is prepared by hand. Edits
   * already made stay, each still undoable.
   */
  const stopAutoEditing = () => {
    if (editJobId) stopJob(editJobId);
    for (const rec of recs) if (rec.photo.edit.status === 'queued' && rec.id !== focusId && !rec.urgent) unqueue(rec);
    for (const rec of recs) {
      if (!rec.photo.picked || !editable(rec) || rec.history || preparing(rec)) continue;
      setRoute(rec, true);
    }
  };

  /** Unticked "Auto edit all": no pick is edited automatically in the background (owner, 4 Dec). */
  const autoQueueAllowed = (_rec: Rec) => autoByDefault;

  const editPicks = (options?: { auto?: boolean }) => {
    const auto = options?.auto !== false;
    autoByDefault = auto;
    if (!auto) { stopAutoEditing(); return; }
    // Auto edit all: every pick, including those opened as shot by hand and not touched since (Auto is applied to each,
    // one Undo step). A pick with hand changes keeps them, and its route.
    for (const rec of recs) {
      if (!rec.photo.picked || !editable(rec)) continue;
      if (rec.byHand) {
        const prepared = !!rec.history || !!rec.restoredRecipe;
        if (prepared && !openedAsShot(rec)) continue;
        const settled = !!rec.history && (rec.photo.edit.status === 'ready' || rec.photo.edit.status === 'left-as-shot');
        if (settled) autoEdit(rec.id);
        else if (prepared || preparing(rec)) rec.autoAsked = true; // applied when it lands
      }
      setRoute(rec, false);
    }
    // Picks still waiting, already queued, or being prepared now: all part of this job. Only those waiting are queued
    // below; the rest are already on their way.
    const unfinished = (rec: Rec) => waitingForEdit(rec) || rec.photo.edit.status === 'queued' || preparing(rec);
    const picks = recs.filter((rec) => rec.photo.picked && editable(rec) && !rec.byHand && unfinished(rec));
    const order = (id: string) => byId.get(id)?.order ?? 0;
    const ids = editOrder(picks.map((rec) => rec.photo), order);
    if (ids.length) {
      // Each call is its own "Editing your best" job, counting exactly what it asked for (owner, 1 Dec: one photo chosen
      // said "1 of 2", and new work piled into a job that had finished). One still running ends here with what it really
      // edited; its photos still waiting move to the new job.
      const running = editJobId ? jobs.get(editJobId) : undefined;
      if (running && !isFinished(running)) endEditJobAsItStands(running);
      const jobId = `j${(nextJobId += 1)}`;
      editJobId = jobId;
      editPaused = false;
      jobs.set(jobId, newJob(jobId, 'edit-best', null, ids.length, Date.now()));
      jobPhotos.set(jobId, { ids: [...ids], admitted: true });
    }
    for (const id of ids) { const rec = byId.get(id) as Rec; if (!preparing(rec)) queueEdit(rec, false); }
  };

  /** The remembered "Auto edit all" setting, at start and whenever it changes: for picks with no route of their own yet. */
  /**
   * The remembered "Auto edit all" setting, at start and whenever it changes: for picks with no route of their own yet.
   * Unticking it is authoritative (owner, 4 Dec: "unticking auto-edit doesn't seem to stop auto-edit"): a running
   * "Editing your best" stops after the photo it is on and nothing more waits in the background. Ticking it again
   * starts nothing by itself; "Edit 50 picks" does.
   */
  const setEditRoute = (auto: boolean) => {
    const on = auto !== false;
    autoByDefault = on;
    if (!on) stopAutoEditing();
  };

  const editNow = (id: string) => {
    const rec = byId.get(id);
    if (!rec || !editable(rec)) return;
    const status = rec.photo.edit.status;
    if (status === 'developing' || status === 'editing' || status === 'ready' || status === 'left-as-shot') return;
    rec.urgent = true;
    queueEdit(rec, true);
  };

  /**
   * Auto for this one photo (Edit's Auto button): the same automatic edit the batch makes, at full Strength with every
   * part on, hand changes kept on top. One Undo step. A photo not measured yet is analysed now in the foreground lane and
   * opens with Auto applied. Never starts or joins the batch.
   */
  const autoEdit = (id: string) => {
    const rec = byId.get(id);
    if (!rec || !editable(rec)) return;
    const auto = rec.photo.edit.auto;
    if (!auto || !rec.history) {
      rec.autoAsked = true;
      if (waitingForEdit(rec) || rec.photo.edit.status === 'queued') { rec.urgent = true; queueEdit(rec, true); }
      return;
    }
    const present = presentOf(rec);
    applyStep(rec, { ...present, recipe: recipeWithParts(auto.recipe, 1, present.manual, undefined), strength: 1, off: undefined });
  };

  // ---------------------------------------------------------------- review changes, Undo

  const scheduleRender = (rec: Rec) => {
    if (rec.renderTimer) clearTimeout(rec.renderTimer);
    if (!rec.photo.edit.afterUrl) return; // nothing on screen yet: the edit itself will render the current recipe
    rec.renderTimer = setTimeout(() => { rec.renderTimer = null; void renderNow(rec); }, RENDER_DELAY_MS);
  };

  /**
   * `ifResident`: the lossless upgrade of a background pick's JPEG (upgradeToExact). It says Preview until the exact
   * picture lands, and if the working copy has gone, or the render fails, the JPEG simply stays: nothing is developed again.
   */
  const renderNow = async (rec: Rec, ifResident = false, quick = !ifResident) => {
    if (!live(rec) || !rec.history) return;
    const seq = (rec.renderSeq += 1);
    const recipe = rec.history.present.recipe;
    const askedAt = ifResident ? now() : rec.stepAt || now();
    if (!ifResident && rec.photo.edit.renderState !== 'refining') setEdit(rec, { renderState: 'refining' });
    let reply: EditReply;
    try {
      reply = await askEdit('foreground', { type: 'render', job: (nextJob += 1), id: rec.id, recipe, ...(ifResident ? { ifResident } : {}), ...(quick ? { quick } : {}) }, [], RENDER_TIMEOUT_MS);
    } catch (error) {
      if (!ifResident && live(rec) && seq === rec.renderSeq) setEdit(rec, { message: keyOf(error, 'msgEditFailed'), renderState: 'preview' });
      return;
    }
    if (reply.type === 'superseded') return; // a newer render for this photo replaced it
    if (!live(rec) || seq !== rec.renderSeq) { if (reply.type === 'rendered') closeBitmap(reply.bitmap); return; }
    // An upgrade that lands after focus moved on is not kept: the JPEG already shows that recipe.
    if (ifResident && reply.type === 'rendered' && rec.id !== focusId) { closeBitmap(reply.bitmap); return; }
    if (reply.type === 'rendered' && reply.stale) {
      // The recipe finished on the kept stage of other stage settings (a Noise change, or Exposure across a half stop):
      // on screen at once, said as Refining (never Exact), and the exact render on the new stage is asked for now.
      closeBitmap(rec.exact);
      rec.exact = reply.bitmap;
      rec.exactSeq += 1;
      mark('v3:quick', { id: rec.id, ms: Math.round(now() - askedAt), renderMs: Math.round(reply.ms) });
      setEdit(rec, { renderState: 'refining', exactSeq: rec.exactSeq });
      void renderNow(rec, false, false);
      return;
    }
    if (reply.type === 'rendered') {
      // The exact picture lands as a bitmap at once; the JPEG for object URLs follows later, at low priority.
      closeBitmap(rec.exact);
      rec.exact = reply.bitmap;
      rec.exactSeq += 1;
      const at = now();
      mark('v3:exact', { id: rec.id, ms: Math.round(at - askedAt), renderMs: Math.round(reply.ms) });
      exactShown(rec);
      setEdit(rec, {
        renderState: 'exact', exactAt: at, exactSeq: rec.exactSeq,
        message: rec.photo.edit.message === 'msgEditFailed' || rec.photo.edit.message === 'msgEditTimedOut' ? null : rec.photo.edit.message,
      });
      upgradedId = ifResident ? rec.id : upgradedId === rec.id ? null : upgradedId;
      if (!ifResident) void encodeAfter(rec, seq); // an upgrade renders the recipe its JPEG already shows
    } else if (reply.type === 'missing' && !ifResident) {
      // The worker let this photo's working copy go: develop it again, keeping the recipe and its Undo history.
      rec.urgent = true;
      queueEdit(rec, true);
    }
  };

  /**
   * A background pick shows its quality-0.9 JPEG (no bitmap, so no memory held for it). When it has stayed on screen for
   * UPGRADE_SETTLE_MS, render it once from the working copy the foreground lane adopted, so the picture becomes exact
   * without a slider being moved. Photos only passed through get no render, and one upgrade runs at a time, so the photo
   * on screen never waits behind a queue of them. Never over a render already asked for (that one makes it exact, or
   * develops it again if the copy has gone). The bitmap is let go when focus leaves (leaveUpgrade).
   */
  let upgradeTimer: ReturnType<typeof setTimeout> | null = null;
  /** The photo focus has settled on (until its upgrade starts), the one upgrade in flight, and the photo holding an upgrade bitmap. */
  let settledOn: string | null = null;
  let upgrading = false;
  let upgradedId: string | null = null;

  const wantsUpgrade = (rec: Rec) => !rec.exact && !!rec.history && !!rec.photo.edit.afterUrl && !rec.renderTimer
    && rec.photo.edit.renderState === 'preview' && (rec.photo.edit.status === 'ready' || rec.photo.edit.status === 'left-as-shot');

  const startUpgrade = () => {
    const rec = focusId && focusId === settledOn ? byId.get(focusId) : undefined;
    if (upgrading || !rec || !wantsUpgrade(rec)) return;
    upgrading = true;
    settledOn = null; // one try per visit: a copy that has gone keeps its JPEG, and is not asked for again
    void renderNow(rec, true).finally(() => { upgrading = false; startUpgrade(); });
  };

  const upgradeToExact = (rec: Rec) => {
    if (!wantsUpgrade(rec)) return;
    if (rec.id === settledOn) { startUpgrade(); return; }
    if (upgradeTimer) clearTimeout(upgradeTimer);
    upgradeTimer = setTimeout(() => {
      upgradeTimer = null;
      if (rec.id !== focusId) return;
      settledOn = rec.id;
      startUpgrade();
    }, UPGRADE_SETTLE_MS);
  };

  /** Focus leaves a photo: its waiting upgrade is dropped, and an upgrade-only bitmap is let go (its JPEG stays). */
  const leaveUpgrade = () => {
    if (upgradeTimer) clearTimeout(upgradeTimer);
    upgradeTimer = null;
    settledOn = null;
    const rec = upgradedId ? byId.get(upgradedId) : undefined;
    upgradedId = null;
    if (!rec?.exact) return;
    closeBitmap(rec.exact);
    rec.exact = null;
    if (rec.photo.edit.renderState === 'exact') setEdit(rec, { renderState: 'preview', exactAt: null });
  };

  /** The JPEG of the last exact render, for `afterUrl` (kept for views that show an image URL). */
  const encodeAfter = async (rec: Rec, seq: number) => {
    let reply: EditReply;
    try {
      reply = await askEdit('foreground', { type: 'encode', job: (nextJob += 1), id: rec.id }, [], RENDER_TIMEOUT_MS);
    } catch {
      return;
    }
    if (reply.type !== 'encoded' || !live(rec) || seq !== rec.renderSeq) return;
    revoke(rec.photo.edit.afterUrl);
    setEdit(rec, { afterUrl: urlFor(reply.after) });
  };

  /** Apply a new edit step (one Undo step, or merged into the last one while a control is being dragged). */
  const applyStep = (rec: Rec, step: EditStep, coalesce?: string) => {
    if (!rec.history) {
      rec.history = new UndoHistory<EditStep>({
        recipe: currentRecipe(rec) ?? originalLook(), strength: rec.strength, manual: currentManual(rec),
        ...(currentOff(rec)?.length ? { off: currentOff(rec) } : {}), framing: currentFraming(rec),
      });
    }
    rec.touched.edit = true;
    rec.restoredRecipe = null;
    rec.restoredManual = undefined;
    rec.restoredOff = undefined;
    rec.restoredFraming = null;
    const before = rec.history.present.recipe;
    // Highlights pulled down hard on a RAW with blown highlights: develop it with them brought back, in the same step.
    if (rec.kind === 'raw' && typeof rec.recoveryOffset === 'number' && pulledForRecovery(step.recipe)) step = { ...step, recipe: withRecovery(step.recipe, rec.recoveryOffset) };
    rec.history.push(step, coalesce);
    showStep(rec, rec.history.present, before);
  };

  const showStep = (rec: Rec, step: EditStep, before?: PhotoEdit) => {
    syncSubject(rec, step);
    rec.strength = step.strength;
    const recipeChanged = !before || JSON.stringify(before) !== JSON.stringify(step.recipe);
    if (detail?.id === rec.id && detail.recoveryEv !== detailDevelopEv(rec, step.recipe)) {
      // A different sensor develop, not a finish change: invalidate even replies already in flight. Dropping the
      // former stage also releases its foreground slot, so it cannot hold up the new develop.
      detailSeq += 1;
      dropDetail();
    }
    const auto = rec.photo.edit.auto;
    const patch: Partial<V3EditState> = {
      recipe: step.recipe, strength: step.strength, framing: step.framing ?? null,
      autoParts: auto ? partsState(auto.recipe, step.off) : [],
    };
    if (recipeChanged) { rec.stepAt = now(); patch.renderState = 'preview'; }
    setEdit(rec, patch);
    persist(rec);
    if (recipeChanged) scheduleRender(rec);
    // Highlights brought back or let go (Auto, the pull, Undo, Reset): the working copy is developed again.
    if (recipeChanged && rec.kind === 'raw' && rec.photo.edit.afterUrl && recoveryEvOf(step.recipe) !== rec.developedEv) scheduleRedevelop(rec);
    // A person's own step (a slider let go, Undo, Redo) is heard at once, not folded into the next frame: a step and an
    // Undo within one frame left the slider showing the undone value, its value prop never having changed.
    fire();
  };

  /** The present step with some fields replaced (the others carried over). */
  const presentOf = (rec: Rec): EditStep => rec.history?.present
    ?? { recipe: currentRecipe(rec) ?? originalLook(), strength: rec.strength, manual: currentManual(rec), off: currentOff(rec), framing: currentFraming(rec) };

  const updateRecipe = (id: string, patch: Partial<PhotoEdit>) => {
    const rec = byId.get(id);
    if (!rec || !patch || typeof patch !== 'object') return;
    const present = presentOf(rec);
    applyStep(rec, { ...present, recipe: patchRecipe(present.recipe, patch), strength: rec.strength, manual: mergeManual(present.manual, patch) }, patchKey(patch));
  };

  const setStrength = (id: string, strength: number) => {
    const rec = byId.get(id);
    const auto = rec?.photo.edit.auto;
    if (!rec || !auto || !Number.isFinite(strength)) return;
    const s = clamp(strength, 0, 1);
    const present = presentOf(rec);
    // Strength scales only the automatic edit's switched-on parts: hand changes stay on top, exactly as they were set.
    applyStep(rec, { ...present, recipe: recipeWithParts(auto.recipe, s, present.manual, present.off), strength: s }, 'strength');
  };

  const setAutoParts = (id: string, parts: readonly V3AutoPart[], on: boolean) => {
    const rec = byId.get(id);
    const auto = rec?.photo.edit.auto;
    if (!rec || !auto || !Array.isArray(parts) || !parts.length) return;
    const present = presentOf(rec);
    const off = switchParts(present.off, parts, on);
    if (JSON.stringify(off) === JSON.stringify(present.off ?? [])) return;
    applyStep(rec, { ...present, recipe: recipeWithParts(auto.recipe, present.strength, present.manual, off), off });
  };

  const setAutoPart = (id: string, part: V3AutoPart, on: boolean) => setAutoParts(id, [part], on);

  const setFraming = (id: string, framing: PhotoFraming | null) => {
    const rec = byId.get(id);
    if (!rec) return;
    const clean = framing === null ? null : sanitiseFraming(framing);
    if (framing !== null && !clean) return; // malformed: never stored
    const next = clean && !isWholeFrame(clean) ? clean : null;
    const present = presentOf(rec);
    if (JSON.stringify(next) === JSON.stringify(present.framing ?? null)) return;
    applyStep(rec, { ...present, framing: next });
  };

  const setMasks = (id: string, masks: Mask[]) => {
    if (!Array.isArray(masks)) return;
    // An empty list is kept as a hand change (not removed), so Strength never brings Auto's masks back.
    updateRecipe(id, { masks: masks.map((mask) => ({ ...mask })) });
  };

  const setHeal = (id: string, spots: HealSpot[]) => {
    if (!Array.isArray(spots)) return;
    updateRecipe(id, { heal: spots.map((spot) => ({ ...spot })) });
  };

  const copyEditTo = (id: string, ids: readonly string[], parts?: readonly EditPart[]): number => {
    const source = byId.get(id);
    if (!source) return 0;
    const from = presentOf(source);
    const only = parts === undefined ? null : cleanParts(parts);
    if (only && only.length === 0) return 0;
    let count = 0;
    for (const target of new Set(ids)) {
      const rec = byId.get(target);
      if (!rec || rec === source || !editable(rec)) continue;
      const present = presentOf(rec);
      const auto = rec.photo.edit.auto;
      if (only) {
        // Only the chosen parts: the photo keeps its own changes in the rest, and its own frame unless 'crop' was chosen.
        const manual = mergeManualParts(present.manual, from.manual, only);
        const off = mergeOffParts(present.off, from.off, only);
        // No Auto edit: a hand change that goes returns to its base value (exposure 0, not missing; editParts.ts).
        const recipe = auto ? recipeWithParts(auto.recipe, present.strength, manual, off) : recipeWithManual(present.recipe, present.manual, manual);
        const framing = only.includes('crop') ? (from.framing ? structuredClone(from.framing) : null) : present.framing ?? null;
        applyStep(rec, { recipe, strength: present.strength, manual: Object.keys(manual).length ? manual : undefined, off: off.length ? off : undefined, framing });
        count += 1;
        continue;
      }
      const recipe = auto ? recipeWithParts(auto.recipe, present.strength, from.manual, from.off) : patchRecipe(present.recipe, from.manual ?? {});
      applyStep(rec, { recipe, strength: present.strength, manual: from.manual ? { ...from.manual } : undefined, off: from.off ? [...from.off] : undefined, framing: present.framing ?? null }); // the base frame is the photo's own, never pasted (like resetEdit)
      count += 1;
    }
    return count;
  };

  const undo = (id: string) => {
    const rec = byId.get(id);
    const step = rec?.history?.undo();
    if (rec && step) showStep(rec, step);
  };

  const redo = (id: string) => {
    const rec = byId.get(id);
    const step = rec?.history?.redo();
    if (rec && step) showStep(rec, step);
  };

  const resetEdit = (id: string) => {
    const rec = byId.get(id);
    if (!rec) return;
    // Back to as shot: Strength 0, every Auto part off, no hand changes. The base frame is not a look, so it stays.
    applyStep(rec, { recipe: { ...DEFAULT_EDIT }, strength: 0, manual: {}, off: [...switchParts([], autoPartsIn(rec.photo.edit.auto?.recipe ?? DEFAULT_EDIT), false)], framing: currentFraming(rec) });
  };

  // ---------------------------------------------------------------- the photo on screen, the drag pause, prefetch

  let focusId: string | null = null;

  const setInteracting = (active: boolean) => {
    drag = dragAt(drag, active === true, now());
    if (pipelineResume) { clearTimeout(pipelineResume); pipelineResume = null; }
    if (active === true) pipeline.pause(true);
    else pipelineResume = setTimeout(() => { pipelineResume = null; pipeline.pause(false); }, DRAG_PAUSE_MS);
  };

  /** When the photo on screen came on screen, until its exact picture lands ('v3:focus-exact', the owner's tier 1). */
  let focusShownAt: { id: string; at: number } | null = null;
  /** An exact picture landed (from its analyse or a render): the photo on screen's first one is measured. */
  const exactShown = (rec: Rec) => {
    if (focusShownAt?.id !== rec.id) return;
    measureSince('v3:focus-exact', focusShownAt.at, { id: rec.id, editing: editQueue.length, importing: arrivingCount + measureQueue.length });
    focusShownAt = null;
  };
  /** Cull-first (cullAhead.ts): the frames the person is about to look at are measured before the rest. */
  const setCullAhead = (ids: readonly string[]) => {
    if (!ids.length || measureQueue.length < 2) return;
    const ordered = frontLoad(measureQueue, (rec) => rec.id, ids);
    measureQueue.splice(0, measureQueue.length, ...ordered);
  };
  const setFocus = (id: string | null, neighbours: readonly string[] = []) => {
    const onScreen = id && byId.has(id) ? id : null;
    if (onScreen !== focusId) { leaveUpgrade(); focusShownAt = onScreen ? { id: onScreen, at: now() } : null; }
    focusId = onScreen;
    pipeline.focus(focusId);
    syncLanes();
    // One full-size picture at a time: another photo's kept full detail goes when the photo on screen changes.
    if (detail && detail.id !== focusId && detailActive !== detail.id) dropDetail();
    if (!focusId) return;
    const rec = byId.get(focusId)!;
    // The photo on screen: analysed now, in the foreground lane, when it is a pick still waiting.
    if (rec.photo.picked && waitingForEdit(rec)) editNow(rec.id);
    // A pick that came back ready from an earlier session: drawn again now (one develop, its kept recipe as the base).
    else if (needsRedraw(rec)) { rec.urgent = true; queueEdit(rec, true); }
    else if (rec.photo.edit.status === 'queued') { rec.urgent = true; queueEdit(rec, true); }
    // A background pick on screen: its JPEG is upgraded to the exact picture, if its working copy is still kept.
    else upgradeToExact(rec);
    // Its neighbours are prepared next, nearest first, right behind it.
    const next = prefetchOrder(focusId, neighbours).map((n) => byId.get(n)).filter((r): r is Rec => !!r && r.photo.edit.status === 'queued');
    for (const neighbour of next.reverse()) {
      const at = editQueue.indexOf(neighbour.id);
      if (at < 0) continue;
      editQueue.splice(at, 1);
      editQueue.splice(editQueue[0] === focusId ? 1 : 0, 0, neighbour.id);
    }
    // The screen previews Edit shows until each photo's analyse lands (a photo already edited needs none).
    const unedited = [focusId, ...neighbours].filter((n) => !byId.get(n)?.photo.edit.afterUrl);
    if (unedited.length) void screenPreview(unedited[0], unedited.slice(1));
  };

  // ---------------------------------------------------------------- screen previews (screenPreviewCache.ts)

  /** At most eight held; one let go is revoked, and its photo shows the grid thumbnail again. */
  const screens = new ScreenPreviewCache((id, url) => {
    revoke(url);
    const rec = byId.get(id);
    if (rec && rec.photo.screenUrl === url) setPhoto(rec, { screenUrl: null });
  });
  interface ScreenWant { rec: Rec; promise: Promise<string | null>; resolve: (url: string | null) => void }
  /** Asked for and not started yet, in order; and the one being made (one at a time, in a measure worker of its own). */
  let screenQueue: ScreenWant[] = [];
  let screenRunning: ScreenWant | null = null;
  let screenWorker: Worker | null = null;
  let screenAsk: { job: number; resolve: (reply: ScreenReply | null) => void; timer: ReturnType<typeof setTimeout> } | null = null;
  /** Photos found to have no screen preview (a RAW with no mid JPEG inside): never asked again this session. */
  const noScreen = new Set<string>();

  const screenable = (rec: Rec) => live(rec) && included(rec) && rec.photo.stage === 'measured' && !noScreen.has(rec.id);

  const stopScreenWorker = () => {
    screenWorker?.terminate();
    screenWorker = null;
    const ask = screenAsk;
    screenAsk = null;
    if (ask) { clearTimeout(ask.timer); ask.resolve(null); }
  };

  /** The worker's answer, or null when it failed or ran out of time (then not remembered as "none"). */
  const askScreen = (job: ScreenJob) => new Promise<ScreenReply | null>((resolve) => {
    if (!screenWorker) {
      const worker = new Worker(new URL('./measureWorker.ts', import.meta.url), { type: 'module', name: 'inflight-v3-screen' });
      worker.onmessage = (event: MessageEvent<ScreenReply>) => {
        const ask = screenAsk;
        if (!ask || event.data.job !== ask.job) return;
        screenAsk = null;
        clearTimeout(ask.timer);
        ask.resolve(event.data);
      };
      worker.onerror = (event) => { event.preventDefault(); stopScreenWorker(); };
      screenWorker = worker;
    }
    screenAsk = { job: job.job, resolve, timer: setTimeout(stopScreenWorker, MEASURE_TIMEOUT_MS) };
    screenWorker.postMessage(job);
  });

  const makeScreen = async (rec: Rec): Promise<string | null> => {
    const started = now();
    let picture: Blob | undefined;
    // A linked photo (desktop) is read from where it is, one whole read, as the measure does.
    if (!screenable(rec)) return null;
    let file: File;
    try { file = await bytesOf(rec); } catch { return null; }
    if (rec.kind === 'heic') {
      try { picture = await decodeHeifForDisplay(file); } catch { return null; }
    }
    if (!screenable(rec)) return null;
    const reply = await askScreen({ type: 'screen', job: (nextJob += 1), file, name: rec.file.name, kind: rec.kind, ...(picture ? { picture } : {}) });
    if (!reply || !live(rec)) return null;
    if (!reply.preview) { noScreen.add(rec.id); return null; }
    const url = urlFor(reply.preview);
    screens.put(rec.id, url);
    setPhoto(rec, { screenUrl: url });
    mark('v3:screen-preview', { id: rec.id, ms: Math.round(now() - started), bytes: reply.preview.size });
    return url;
  };

  const pumpScreen = () => {
    if (disposed || screenRunning || !screenQueue.length) return;
    const want = screenQueue.shift() as ScreenWant;
    screenRunning = want;
    void makeScreen(want.rec).catch(() => null).then((url) => {
      if (screenRunning === want) screenRunning = null;
      want.resolve(url);
      pumpScreen();
    });
  };

  const wantScreen = (rec: Rec): Promise<string | null> => {
    const held = screens.get(rec.id);
    if (held) return Promise.resolve(held);
    if (screenRunning?.rec === rec) return screenRunning.promise;
    const queued = screenQueue.find((want) => want.rec === rec);
    if (queued) return queued.promise;
    let resolve!: (url: string | null) => void;
    const promise = new Promise<string | null>((done) => { resolve = done; });
    screenQueue.push({ rec, promise, resolve });
    return promise;
  };

  /** Drop every screen preview and request (clear and dispose): requests resolve null, URLs are revoked. */
  const forgetScreens = () => {
    const waiting = screenQueue;
    screenQueue = [];
    for (const want of waiting) want.resolve(null);
    screens.clear();
    noScreen.clear();
  };

  const screenPreview = (id: string, neighbours: readonly string[] = []): Promise<string | null> => {
    const wanted = [id, ...neighbours.filter((n) => n !== id)].map((n) => byId.get(n)).filter((r): r is Rec => !!r && screenable(r));
    // Requests not started yet for photos no longer on or beside the screen are dropped.
    const keep = new Set(wanted);
    const dropped = screenQueue.filter((want) => !keep.has(want.rec));
    screenQueue = screenQueue.filter((want) => keep.has(want.rec));
    for (const want of dropped) want.resolve(null);
    const asked = wanted.map(wantScreen);
    // The photo first, then its neighbours, nearest first.
    screenQueue.sort((a, b) => wanted.indexOf(a.rec) - wanted.indexOf(b.rec));
    pumpScreen();
    return wanted[0]?.id === id ? asked[0] : Promise.resolve(null);
  };

  // ---------------------------------------------------------------- the core budget (src/core/v3LaneBudget.ts)

  /** A `v3:lanes` mark at each budget change, only with `?v3speed=1` (marks are kept by the page until it closes). */
  const laneMarks = speedSpecOn();

  /** What is running now, for the core budget. */
  const laneActivity = (): CoreActivity => ({
    importing: arrivingCount > 0 || admitting() > 0 || measureQueue.length > 0 || measuringNow() > 0 || pipeline.scheduler.pending() > 0,
    editing: focusId !== null || editQueue.length > 0 || lanes.foreground.waiting.size > 0 || lanes.background.waiting.size > 0,
    exporting: exportStops.size > 0,
  });

  /**
   * Re-size the lanes at a job boundary (a measure, an edit job, an export or a pipeline step began or ended, or the
   * photo on screen changed). Nothing running is stopped: the measure pool lets idle workers go (pumpMeasure), the
   * pipeline starts fewer tasks, and an edit lane takes its new tone helpers at its next render (TonePool.resize).
   * Live drafts are drawn on the GPU by the page (src/v3/ui/live/gpuPreview.ts) and take no lane.
   */
  /** The photo on screen is waiting for or being developed or analysed: tier 1 in the one order (workPriority.ts). */
  const previewBusy = (): boolean => {
    const rec = focusId ? byId.get(focusId) : undefined;
    const status = rec?.photo.edit.status;
    return status === 'queued' || status === 'developing' || status === 'editing';
  };

  function syncLanes(): void {
    if (disposed) return;
    const next = coreBudget({ ...device, activity: laneActivity() });
    // The measure workers busy now (a HEIC still being decoded counts: its slot is taken), and while photos wait to be
    // measured, the workers they will take: a measure that has just finished never lends its core to the pipeline.
    // While the photo on screen is being developed or analysed (tier 1, workPriority.ts), the pipeline keeps at most
    // PIPELINE_BESIDE_PREVIEW tasks going: its models compete for the same cores and memory.
    const fair = pipelineWorkers(next, measuringNow(), measureQueue.length);
    const pipe = previewBusy() ? Math.min(fair, PIPELINE_BESIDE_PREVIEW) : fair;
    if (pipe !== pipelineSize) { pipelineSize = pipe; pipeline.scheduler.replan(poolPlan()); }
    const resized = !sameBudget(budget, next);
    if (resized) budget = next;
    sizeDevelops();
    // Sent on an export starting or ending too: that moves helpers between the lanes without changing the budget.
    for (const lane of Object.keys(lanes) as Lane[]) sendHelpers(lane);
    if (!resized) return;
    trimMeasure();
    if (laneMarks) {
      mark('v3:lanes', { ...next, measure: measureWorkers(next), pipeline: pipe, toneHelpers: { foreground: helpersFor('foreground'), background: helpersFor('background') } });
    }
  }

  /**
   * The develop pool (src/core/v3LaneBudget.ts `developPoolSize`): how many full-size develops run side by side for exports
   * and background edits, from the foreground lane's cores and the memory at the measured peak of one develop. It sizes
   * both the RAW decoder workers and the full-size lock, so a slot always has a decoder. Running develops are never
   * stopped; the photo on screen and the 100% stage take the first slot that comes free (heavyLock.ts).
   */
  let developPool: DevelopPool | null = null;
  function sizeDevelops(): void {
    const pool = developPoolSize({
      ownExtraBytes: Math.max(0, heavy.taken() - 1) * PAGE_PEAK_PER_EXTRA_DEVELOP,
      route: develop.route() === 'native' ? 'native' : 'wasm', mobile: device.mobile, cores: device.cores, deviceMemoryGB: device.deviceMemoryGB,
      freeMemoryBytes: freeMemoryMB === undefined ? null : freeMemoryMB * 1024 * 1024, budget,
    });
    // The photo on screen's own slot beyond the pool's (workPriority.ts): desktop with enough memory measured free.
    heavy.reserve(foregroundReserve({
      route: develop.route() === 'native' ? 'native' : 'wasm', mobile: device.mobile, freeMemoryBytes: freeMemoryMB === undefined ? null : freeMemoryMB * 1024 * 1024,
    }));
    if (developPool?.size === pool.size) { developPool = pool; return; }
    developPool = pool;
    heavy.resize(pool.size);
    setRawDevelopWorkers(pool.size);
    if (laneMarks) mark('v3:develop-pool', { ...pool });
  }

  /** The lanes as they are now, for the speed spec and a person checking a real machine (`?v3speed=1` only). */
  const laneReadout = () => ({
    ...budget, backgroundBusy: backgroundBusy(), rendering: rendering(), developPool, developsRunning: heavy.taken(), measure: measureWorkers(budget), measureWorkers: slots.length, measuring: measuringNow(),
    pipeline: pipeline.scheduler.pool.workers, pipelineRunning: pipeline.scheduler.running().length,
    toneHelpers: { foreground: helpersFor('foreground'), background: helpersFor('background') }, activity: laneActivity(),
  });

  // ---------------------------------------------------------------- proxy, focus crop, 100% detail

  const proxy = async (id: string, edge?: number): Promise<V3Proxy | null> => {
    const rec = byId.get(id);
    const recipe = rec ? currentRecipe(rec) : null;
    if (!rec || !recipe || !rec.history) return null;
    const cap = proxyEdge(edge, typeof screen !== 'undefined' ? Math.max(screen.width, screen.height) : undefined);
    const started = now();
    let reply: EditReply;
    try {
      reply = await askEdit('foreground', { type: 'proxy', job: (nextJob += 1), id, recipe, edge: cap }, [], RENDER_TIMEOUT_MS);
    } catch {
      return null;
    }
    if (reply.type !== 'proxied') return null;
    mark('v3:proxy', { id, ms: Math.round(now() - started), width: reply.width, height: reply.height });
    if (!live(rec)) { closeBitmap(reply.bitmap); return null; }
    return { id, bitmap: reply.bitmap, width: reply.width, height: reply.height, edge: reply.edge, maskAlphas: reply.maskAlphas, stageKey: reply.stageKey };
  };

  const asShotWhite = (id: string): Promise<{ kelvin: number; duv: number } | null> => {
    const rec = byId.get(id);
    const root = rec ? rec.copyOf ?? rec : null;
    if (!root || root.kind !== 'raw' || root.photo.stage === 'unreadable') return Promise.resolve(null);
    root.asShot ??= bytesOf(root).then((file) => asShotWhiteInBrowser(file)).catch(() => null);
    return root.asShot;
  };

  const focusCrop = async (id: string, size = FOCUS_CROP_SIZE, centre: V3Point | null = null): Promise<V3FocusCrop | null> => {
    const rec = byId.get(id);
    if (!rec || rec.photo.stage === 'unreadable' || typeof createImageBitmap !== 'function') return null;
    const started = now();
    let picture: Blob | null = null;
    let source: V3FocusCrop['source'] = 'file';
    try {
      const file = await bytesOf(rec);
      if (rec.kind === 'raw') { picture = await extractRawPreview(file); source = 'embedded'; }
      else if (rec.kind === 'heic') picture = await decodeHeifForDisplay(file);
      else picture = file;
    } catch {
      picture = null;
    }
    // A RAW with no full-size preview inside: none (the UI says to open it in Edit for 100% after develop).
    if (!picture) return null;
    let whole: ImageBitmap | null = null;
    try {
      whole = await createImageBitmap(picture);
      const plan = planFocusCrop(whole.width, whole.height, rec.photo.exif.focusBox, rec.photo.edit.auto?.subject?.box, size, centre);
      const bitmap = await createImageBitmap(whole, plan.rect.x, plan.rect.y, plan.rect.width, plan.rect.height);
      mark('v3:focus-crop', { id, ms: Math.round(now() - started), source });
      return { bitmap, box: plan.box, centredOn: plan.centredOn, source, previewWidth: whole.width, previewHeight: whole.height };
    } catch {
      return null;
    } finally {
      closeBitmap(whole);
    }
  };

  /**
   * The full-size detail of one photo (100%), in the foreground lane: waiting for the one-at-a-time lock, being made
   * (develop, then stage), ready, or failed (said under the photo, and tried again when the person zooms in again or
   * presses Try again). The lock (#2063) is held while it is made and while the person looks closely, and let go when
   * they leave (an export waiting meanwhile says so in Jobs); editing your best waits while they look (startWait). A ready stage is kept after the person
   * zooms out where the device says it has room (roomyDevice), so zooming in again is instant; it is let go for another
   * photo, for an export when nobody is looking at it, and on a device that does not say it has room.
   */
  const detailDevelopEv = (rec: Rec, recipe: PhotoEdit | null) => rec.kind === 'raw' ? recoveryEvOf(recipe) : undefined;

  interface DetailState {
    id: string;
    /** An input to sensor development, not part of the reusable edit stage or finish. */
    recoveryEv: number | undefined;
    state: 'waiting' | 'making' | 'ready' | 'failed';
    ready: Promise<boolean>;
    /** Set once the lock is granted, until the stage is made (or fails). */
    release: (() => void) | null;
    progress: V3DetailProgress;
    /**
     * Only the region around the tiles on screen was staged, from the full develop the worker keeps (the desktop app,
     * regionDetail.ts): a pan past it stages the next region from that develop, with no new develop.
     */
    area?: boolean;
  }
  let detail: DetailState | null = null;
  /** The photo open on the 100% view's region decoder (regionDetail.ts), and its upright full size. */
  let regionOpen: { id: string; size: PixelSize } | null = null;

  /**
   * The 100% view's picture as one region of the full-size develop (owner, 1 Dec: develop just the viewport and the
   * subject, with 30% either side): the tiles asked for and the subject's box, padded, then room for the edit. The photo is
   * opened on the region decoder once (the file decoded, the frame's noise read), so a pan develops only its own region.
   */
  const openRegionSource = async (rec: Rec, rects: readonly V3PixelRect[]) => {
    const settings = rec.frameSettings;
    if (!settings) throw new Error('msgDetailFailed');
    const file = await bytesOf(rec);
    const limit = { timeoutMs: developTimeoutMs(file.size) };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!regionOpen || regionOpen.id !== rec.id) {
        const started = now();
        const opened = await openRegionDevelop(rec.id, file, settings, limit);
        rec.frameSettings = opened.settings;
        regionOpen = { id: rec.id, size: opened.size };
        mark('v3:region-open', { id: rec.id, ms: Math.round(now() - started) });
      }
      const size = regionOpen.size;
      const area = regionFor(rects, refinedSubject(rec.photo)?.box ?? null, size);
      if (!area) throw new Error('msgDetailFailed');
      const started = now();
      try {
        const got = await developRegionInBrowser(rec.id, area, limit);
        mark('v3:region', { id: rec.id, ms: Math.round(now() - started), ...area, share: Math.round((1000 * area.width * area.height) / (size.width * size.height)) / 1000 });
        return { source: { buffer: got.picture } as EditSource, transfer: [got.picture] as Transferable[], region: { x: got.x, y: got.y, fullWidth: size.width, fullHeight: size.height } };
      } catch (error) {
        // The decoder was replaced (out of room, or stopped): open the photo again, once.
        regionOpen = null;
        if (attempt === 1) throw error;
      }
    }
    throw new Error('msgDetailFailed');
  };
  /** Whether detail currently blocks background picks; also used by the Jobs receipt. */
  const detailLooked = () => yieldToDetail(detailActive !== null, detail?.id === detailActive ? detail?.state : undefined,
    developPool?.memoryFrom === 'measured' ? heavy.slots() : 1);
  /** The photo being looked at closely (DetailTiles on screen, or Share drawing from the full develop). */
  let detailActive: string | null = null;
  let detailSeq = 0;
  /** How many times full detail was opened per photo (v3:detail-open marks carry the count and why), to find repeat makes. */
  const detailOpens = new Map<string, number>();

  /** The full-size slot held while a photo is looked at closely (openDetail), or null. */
  let detailSlot: (() => void) | null = null;

  /** What full detail or a job waits for: the photo looked at closely, an export, or a photo being edited. */
  const heavyWaitingFor = (): V3WaitingFor | null => {
    if (detailSlot) return 'detail';
    if (exportsActive > 0) return 'export';
    return recs.some((r) => r.photo.edit.status === 'developing' || r.photo.edit.status === 'editing') ? 'edit' : null;
  };

  /** What the snapshot says about full detail: only for the photo being looked at, and never once it is ready. */
  function detailNow(): V3DetailProgress | null {
    const d = detail;
    if (!d || detailActive !== d.id || d.state === 'ready') return null;
    return d.progress.step === 'waiting' ? { ...d.progress, waitingFor: heavyWaitingFor() } : { ...d.progress };
  }

  /**
   * Keeping a full-size stage after zoom-out (about 270 MB for 45 MP, more with the unstaged copy) only where the
   * browser says the device has 8 GB or more. Safari, Firefox and iOS do not say (no navigator.deviceMemory): unknown is
   * treated as not roomy, so the stage goes on zoom-out there, as before. Chrome reports at most 8.
   */
  const roomyDevice = () => {
    const memory = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    return typeof memory === 'number' && memory >= 8;
  };

  /** Let the full detail go (another photo, an export that needs the room, a failure, or clearing). */
  function releaseSlot() {
    const release = detailSlot;
    detailSlot = null;
    release?.();
  }

  function dropDetail() {
    releaseSlot();
    const d = detail;
    if (!d) return;
    detail = null;
    lanes.foreground.worker?.postMessage({ type: 'forget', detailOnly: true, id: d.id } satisfies EditJob);
    changed();
  }

  /** Other full-size work is about to start: the kept unstaged copy goes, so at most two full-size pictures exist. */
  const trimDetailForRoom = () => {
    if (detail?.state === 'ready') lanes.foreground.worker?.postMessage({ type: 'forget', detailOnly: true, sourceOnly: true, id: detail.id } satisfies EditJob);
  };

  const failedKey = (key: string | null) => (key === 'msgDevelopTimedOut' || key === 'msgEditTimedOut' ? 'msgDetailTimedOut' : 'msgDetailFailed');

  const openDetail = (
    rec: Rec, recipe: PhotoEdit, restage = false, regionRects?: readonly V3PixelRect[], areaRects?: readonly V3PixelRect[], step = 1,
  ): DetailState => {
    // Another photo's full detail goes first (one full-size picture at a time). A restage keeps the worker's kept develop,
    // and the slot the person's look already holds: let go, the next background pick would take it in between.
    const held = restage ? detailSlot : null;
    if (restage) detailSlot = null;
    if (detail && !restage) dropDetail();
    else detail = null;
    let resolveReady!: (ok: boolean) => void;
    const ready = new Promise<boolean>((resolve) => { resolveReady = resolve; });
    const session: DetailState = {
      id: rec.id, recoveryEv: detailDevelopEv(rec, recipe), state: 'waiting', ready, release: null, progress: { id: rec.id, progress: 0, step: 'waiting', startedAt: now() }, ...(areaRects ? { area: true } : {}),
    };
    // The region on screen and the subject, for the worker to stage around (regionDetail.ts regionFor).
    const area = areaRects ? { rects: areaRects.map((r) => ({ ...r })), subject: refinedSubject(rec.photo)?.box ?? null, step } : undefined;
    detail = session;
    changed();
    const set = (patch: Partial<V3DetailProgress>) => { session.progress = { ...session.progress, ...patch }; if (detail === session) changed(); };
    void (async () => {
      const release = held ?? await holdHeavy();
      session.release = release;
      let ok = false;
      let failure: string | null = null;
      try {
        if (detail !== session) throw new Error('superseded');
        session.state = 'making';
        let reply: EditReply | null = null;
        if (restage) {
          // A Noise or Heal change: stage again from the full develop the worker kept, with no new develop.
          set({ step: 'staging', progress: 0.4, startedAt: now() });
          reply = await askEdit('foreground', { type: 'detail-open', job: (nextJob += 1), id: rec.id, recipe, ...(area ? { area } : {}) }, [], STAGE_TIMEOUT_MS,
            (progress) => set({ progress: Math.max(0.4, progress) }));
          if (reply.type === 'missing') reply = null;
        }
        if (!reply) {
          if (detail !== session) throw new Error('superseded');
          set({ step: 'developing', progress: 0.1, startedAt: now() });
          // Only the region on screen when the edit allows (regionDetail.ts); else, or if that fails, the whole picture.
          const regional = regionRects ? await openRegionSource(rec, regionRects).catch((error: unknown) => {
            rec.regionRefused = true;
            mark('v3:region-refused', { id: rec.id, why: keyOf(error, 'region develop failed') });
            return null;
          }) : null;
          const opened = regional ?? await openSource(rec, true, { recoveryEv: session.recoveryEv });
          if (detail !== session || session.recoveryEv !== detailDevelopEv(rec, currentRecipe(rec))) throw new Error('superseded');
          if (detail !== session) throw new Error('superseded');
          set({ step: 'staging', progress: 0.4, startedAt: now() });
          reply = await askEdit('foreground', {
            type: 'detail-open', job: (nextJob += 1), id: rec.id, source: opened.source, recipe, keepSource: regional ? false : roomyDevice(),
            ...(regional ? { region: regional.region } : {}), ...(area && !regional ? { area } : {}),
          }, opened.transfer, STAGE_TIMEOUT_MS, (progress) => set({ progress: Math.max(0.4, progress) }));
        }
        if (reply.type === 'detail-ready') { mark('v3:detail-ready', { id: rec.id, ms: Math.round(reply.ms) }); ok = true; }
        else failure = 'msgDetailFailed';
      } catch (error) {
        failure = keyOf(error, 'msgDetailFailed');
      } finally {
        session.release = null;
      }
      // The slot (#2063's lock) is kept while the person is looking at this photo closely, and let go when they leave
      // (cancelDetail), as the lock's own rule says; a stage kept after zoom-out holds no slot.
      if (ok && detail === session && detailActive === session.id) { releaseSlot(); detailSlot = release; } else release();
      if (detail !== session) {
        // Let go meanwhile (another photo): the stage it finished must not stay in the worker.
        if (ok && detail?.id !== session.id) lanes.foreground.worker?.postMessage({ type: 'forget', detailOnly: true, id: session.id } satisfies EditJob);
        resolveReady(false);
        return;
      }
      if (ok) {
        session.state = 'ready';
        // Zoomed out while it was being made, on a device with little room: not kept.
        if (detailActive !== session.id && !roomyDevice()) dropDetail();
        changed();
        resolveReady(true);
        return;
      }
      session.state = 'failed';
      session.progress = { id: rec.id, progress: 0, step: 'failed', message: failedKey(failure) };
      mark('v3:detail-failed', { id: rec.id, reason: failure });
      changed();
      resolveReady(false);
    })();
    return session;
  };

  const detailTiles = async (id: string, rects: readonly V3PixelRect[], step = 1, onTile?: (tile: V3DetailTile) => void, options?: V3DetailTilesOptions): Promise<V3DetailTile[]> => {
    const rec = byId.get(id);
    const edited = rec ? currentRecipe(rec) : null;
    // Before at full detail: the same develop finished with no edit. The develop (recovery) stays the edit's, so no second develop.
    const recipe = edited && options?.unedited ? { ...DEFAULT_EDIT } : edited;
    if (!rec || !recipe || !Array.isArray(rects) || !rects.length || !editable(rec)) return [];
    const seq = (detailSeq += 1);
    // Looking closely: foreground detail takes priority; background work may resume once ready with room in the pool.
    if (detailActive !== id) { detailActive = id; changed(); }
    let restage = false;
    let why = 'first';
    const recoveryEv = detailDevelopEv(rec, edited);
    // A RAW in the browser whose edit is the same on part of the picture: develop only the region on screen. Only for
    // full-size tiles (100%); step tiles between Fit and 100% are shrunk from the whole picture (a region session says
    // 'outside' for them, and the whole picture is developed).
    const regional = step <= 1 && rec.kind === 'raw' && !rec.regionRefused && !!rec.frameSettings && develop.route() === 'wasm' && regionSafe(recipe);
    // The desktop app develops the whole picture (natively, a few seconds) but stages only the region around the tiles on
    // screen: the own denoise of a whole 45 MP frame is minutes (regionDetail.ts areaSafe).
    // Area stages preserve the whole-frame sample grid for step 2/4 as well; avoid whole-frame denoise just to
    // replace the viewport after a slider change. Other recipes and very coarse steps keep the full-stage path.
    const area = (step <= 1 || step === 2 || step === 4) && develop.route() === 'native' && areaSafe(recipe);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let d = detail && detail.id === id && detail.recoveryEv === recoveryEv ? detail : null;
      // Failed: said under the photo, and not tried again on every pan (zoom out and in, or Try again).
      if (d?.state === 'failed') return [];
      if (!d) {
        detailOpens.set(id, (detailOpens.get(id) ?? 0) + 1);
        mark('v3:detail-open', { id, why, restage, opens: detailOpens.get(id), step, unedited: Boolean(options?.unedited), regional, area });
        d = openDetail(rec, recipe, restage, regional ? rects : undefined, area ? rects : undefined, step);
      }
      const ok = await d.ready;
      if (!ok || seq !== detailSeq || recoveryEv !== detailDevelopEv(rec, currentRecipe(rec))) return [];
      const started = now();
      let streamed = 0;
      const receive: Waiting['onTile'] = onTile && (({ id: photoId, rect, bitmap }) => {
        if (seq !== detailSeq || photoId !== id) { closeBitmap(bitmap); return; }
        if (streamed === 0) mark('v3:first-detail-tile', { id, ms: Math.round(now() - started), step });
        streamed += 1;
        onTile({ id, rect, bitmap });
      });
      let reply: EditReply;
      try {
        reply = await askEdit('foreground', { type: 'tile', job: (nextJob += 1), id, recipe, rects: rects.map((r) => ({ ...r })), ...(step > 1 ? { step } : {}), ...(receive ? { stream: true } : {}) }, [], RENDER_TIMEOUT_MS, undefined, receive);
      } catch {
        return [];
      }
      if (reply.type === 'tiles') {
        mark('v3:tiles', { id, ms: Math.round(now() - started), count: streamed + reply.tiles.length, step });
        if (seq !== detailSeq) { for (const tile of reply.tiles) closeBitmap(tile.bitmap); return []; }
        return reply.tiles.map((tile) => ({ id, rect: tile.rect, bitmap: tile.bitmap }));
      }
      if (reply.type === 'outside') {
        // Panned past the staged region. The desktop app stages the region around these tiles from the full develop the
        // worker keeps (no new develop); the browser develops the region around them (the photo stays open on the decoder).
        why = 'outside';
        if (d.area) { if (detail === d) detail = null; restage = true; continue; }
        if (detail === d) dropDetail();
        restage = false;
        continue;
      }
      if (reply.type !== 'missing') return [];
      // The stage no longer matches this recipe (a Noise or Heal change): stage again from the kept develop (no new
      // develop), or develop again when the worker kept none. Once.
      if (detail === d) detail = null;
      restage = true;
      why = 'stage-changed';
    }
    return [];
  };

  /**
   * The person stopped looking closely (zoomed out, Before, another photo, or a Share save finished): waiting requests
   * resolve empty and editing your best carries on. A ready stage is kept where there is room; a failed one is let go,
   * so zooming in again tries again, and so is one still waiting for the lock. One being made finishes (a develop cannot
   * be paused) and is then kept or let go as a ready one is.
   */
  const cancelDetail = (id?: string) => {
    if (id !== undefined && detailActive !== id && detail?.id !== id) return;
    detailSeq += 1;
    detailActive = null;
    releaseSlot();
    const d = detail;
    if (id === undefined) dropDetail();
    // Still only waiting for the lock: not wanted now (it is asked for again on the next zoom).
    else if (d && (d.state === 'waiting' || d.state === 'failed' || (d.state === 'ready' && !roomyDevice()))) dropDetail();
    changed();
  };

  const exactBitmap = (id: string): ImageBitmap | null => byId.get(id)?.exact ?? null;

  // ---------------------------------------------------------------- export

  /** An export, as a job in the snapshot (kept going when the person leaves the place). */
  const runExportJob = (request: V3ExportRequest, onProgress?: (p: V3ExportProgress) => void, signal?: AbortSignal): { jobId: string; done: Promise<V3ExportProgress> } => {
    const ids = [...new Set(Array.isArray(request.photoIds) ? request.photoIds : [])];
    pipeline.exporting(ids);
    const jobId = `j${(nextJobId += 1)}`;
    const stop = new AbortController();
    exportStops.set(jobId, stop);
    syncLanes();
    if (signal) { if (signal.aborted) stop.abort(); else signal.addEventListener('abort', () => stop.abort(), { once: true }); }
    const nameOf = (id: string) => byId.get(id)?.photo.name ?? id;
    const held = [...new Set(request.held ?? [])].filter((id) => !ids.includes(id)).map((id) => ({ id, name: nameOf(id) }));
    putJob({ ...newJob(jobId, 'export', typeof request.name === 'string' && request.name.trim() ? request.name.trim() : null, ids.length, Date.now()), held });
    exportsActive += 1;
    const done = exportPhotosNow(request, (p) => {
      const job = jobs.get(jobId);
      if (job && !isFinished(job)) {
        putJob({
          ...job, done: p.done, total: p.total, currentId: p.current, currentName: p.current ? nameOf(p.current) : null,
          failed: p.failed.map((f) => ({ id: f.id, name: nameOf(f.id), message: f.message })), files: [...(p.files ?? [])],
          ...(p.cloud ? { cloud: p.cloud } : {}),
        });
      }
      if (onProgress) { try { onProgress(p); } catch { /* the caller's own error */ } }
    }, stop.signal, () => stop.abort(), (step, part) => {
      // What the current photo is doing, so the bar never sits at a frozen 0% for a photo that takes minutes.
      const job = jobs.get(jobId);
      if (job && !isFinished(job)) putJob({ ...job, step, part, waitingFor: step === 'waiting' ? heavyWaitingFor() : null });
    }).finally(() => { exportsActive -= 1; void pumpEdits(); }).then((result) => {
      exportStops.delete(jobId);
      syncLanes();
      const job = jobs.get(jobId);
      const files = result.files?.length ?? 0;
      // The receipt says "saved" only for files really written (or handed to the browser), and where.
      if (job) putJob(endJob({ ...job, failed: job.failed.filter((f) => f.message !== 'msgExportCancelled'), step: null, part: 0, waitingFor: null, ...(files > 0 ? { saved: { count: files, where: result.savedTo ?? null } } : {}) }, Date.now(), stop.signal.aborted));
      return result;
    });
    return { jobId, done };
  };

  const exportPhotos = (request: V3ExportRequest, onProgress: (p: V3ExportProgress) => void, signal?: AbortSignal): Promise<V3ExportProgress> =>
    runExportJob(request, onProgress, signal).done;

  const startExport = (request: V3ExportRequest): string => {
    const { jobId, done } = runExportJob(request);
    void done.catch(() => undefined);
    return jobId;
  };

  // Still saves share the full-size drawing session and the platform's save dialogs. Serve the whole jobs in
  // order, not just their individual files; a cancelled waiter must never open a picker or start a render.
  type SaveTurn = (() => void) | null;
  let stillSaving = false;
  const stillWaiters = new Map<AbortSignal, (turn: SaveTurn) => void>();
  const handOnSave = () => {
    const next = stillWaiters.values().next().value;
    if (next) next(handOnSave);
    else stillSaving = false;
  };
  const takeSaveTurn = (signal: AbortSignal): Promise<SaveTurn> => {
    if (!stillSaving) {
      stillSaving = true;
      return Promise.resolve(handOnSave);
    }
    return new Promise((resolve) => {
      const settle = (turn: SaveTurn) => {
        stillWaiters.delete(signal);
        signal.removeEventListener('abort', cancel);
        resolve(turn);
      };
      const cancel = () => settle(null);
      stillWaiters.set(signal, settle);
      signal.addEventListener('abort', cancel, { once: true });
    });
  };

  /** A place's own long work as a job. A throw ends it as failed with the thrown key, never silently. */
  const startTask = (request: V3TaskRequest): string => {
    const jobId = `j${(nextJobId += 1)}`;
    const stop = new AbortController();
    exportStops.set(jobId, stop);
    syncLanes();
    const name = typeof request.name === 'string' && request.name.trim() ? request.name.trim() : null;
    const share = request.kind === 'share';
    const waiting = share && stillSaving;
    const turn = share ? takeSaveTurn(stop.signal) : Promise.resolve(null);
    const row = newJob(jobId, request.kind, name, Number.isFinite(request.total) ? request.total : 0, Date.now());
    putJob(waiting ? { ...row, step: 'waiting', waitingFor: 'export' } : row);
    // A Share save (Formats or Carousel) goes ahead of the edit queue, as an export does.
    const exporting = request.kind === 'export' || request.kind === 'share';
    if (exporting) exportsActive += 1;
    const report = (done: number, total: number) => {
      const job = jobs.get(jobId);
      if (job && !isFinished(job) && Number.isFinite(done) && Number.isFinite(total)) putJob({ ...job, done: Math.max(0, Math.round(done)), total: Math.max(0, Math.round(total)) });
    };
    let release: SaveTurn = null;
    let notes: string[] = [];
    void turn
      .then((granted) => {
        release = granted;
        if (stop.signal.aborted) return { failed: [] };
        const job = jobs.get(jobId);
        if (waiting && job) putJob({ ...job, step: null, waitingFor: null });
        return request.run(report, stop.signal);
      })
      .then((result) => {
        notes = Array.isArray(result?.notes) ? result.notes.filter((line) => typeof line === 'string') : [];
        if (result?.cloud) { const job = jobs.get(jobId); if (job) putJob({ ...job, cloud: result.cloud }); }
        const count = result?.saved?.count;
        const saved = typeof count === 'number' && Number.isFinite(count) && count > 0
          ? { count: Math.round(count), where: typeof result?.saved?.where === 'string' ? result.saved.where : null } : null;
        return { failed: Array.isArray(result?.failed) ? result.failed : [], saved };
      }, (error: unknown) => ({ failed: [{
        id: jobId, name: name ?? '', message: error instanceof Error && /^(video|msg)/.test(error.message) ? error.message : share ? 'msgShareCouldNotDraw' : 'videoErrFailed',
      }], saved: null }))
      .then(({ failed, saved }) => {
        exportStops.delete(jobId);
        if (exporting) { exportsActive -= 1; void pumpEdits(); }
        syncLanes();
        const job = jobs.get(jobId);
        if (!job || isFinished(job)) return;
        // A stopped job is "stopped", not failed: the cancellation itself is not listed as a failure.
        // The run may end itself as cancelled too (the desktop Save dialog or folder question cancelled): nothing saved, so it is stopped.
        const kept = failed.filter((f) => f.message !== 'videoErrCancelled' && f.message !== 'msgExportCancelled');
        const stopped = stop.signal.aborted || kept.length < failed.length;
        const ended = endJob({ ...job, step: null, waitingFor: null, failed: kept, total: Math.max(job.total, kept.length ? 1 : 0), ...(notes.length ? { notes } : {}), ...(saved ? { saved } : {}) }, Date.now(), stopped);
        // A video is one file, so any failure fails it; a Share save fails only when no file was saved (endJob's rule).
        putJob({ ...ended, ...(!share && kept.length && !stopped ? { status: 'failed' as const } : {}) });
      })
      .finally(() => release?.());
    return jobId;
  };

  /** A batch can count a pick that was also requested separately. Stop the batch, not that request. */
  const stopQueuedBatchPick = (rec: Rec) => {
    if (rec.photo.edit.status === 'queued' && analyseLane(rec) === 'background' && !rec.exportWanted) unqueue(rec);
  };

  /** Stop queued background editing; a photo already being edited finishes. */
  const stopAllEditing = () => {
    if (editJobId) { const job = jobs.get(editJobId); if (job && !isFinished(job)) { stopJob(editJobId); return; } }
    for (const rec of recs) stopQueuedBatchPick(rec);
    editPaused = false;
    changed();
  };

  const stopJob = (jobId: string) => {
    if (jobId === EDITING_ALL_JOB) { stopAllEditing(); return; }
    const job = jobs.get(jobId);
    if (!job || isFinished(job)) return;
    if (job.kind === 'export' || job.kind === 'video' || job.kind === 'share' || job.kind === 'learn-style' || job.kind === 'merge') { exportStops.get(jobId)?.abort(); return; }
    if (job.kind === 'import') {
      const follow = jobPhotos.get(jobId);
      putJob(endJob(job, Date.now(), true));
      const stopped = new Set((follow?.ids ?? []).map((id) => byId.get(id))
        .filter((rec): rec is Rec => !!rec && rec.photo.stage === 'arriving'));
      for (const rec of stopped) {
        byId.delete(rec.id);
        rec.importStop?.abort();
        keys.delete(rec.key);
        pausedIntake.delete(rec);
        headAhead.delete(rec);
        measureAhead.delete(rec);
      }
      arrivingCount = Math.max(0, arrivingCount - stopped.size);
      for (let i = recs.length - 1; i >= 0; i -= 1) if (stopped.has(recs[i])) recs.splice(i, 1);
      for (let i = measureQueue.length - 1; i >= 0; i -= 1) if (stopped.has(measureQueue[i])) measureQueue.splice(i, 1);
      for (const run of [...running.values()]) if (stopped.has(run.rec)) failSlot(run.slot, 'problemCouldNotRead');
      if (follow?.onStopped) {
        const forgotten = new Set([...stopped].map((rec) => rec.key));
        // Some selections may not have reached an admission slice yet. None should return on reopen unless
        // another live import still owns the same key or the photo was already admitted and kept.
        for (let at = admitHead; at < admitQueue.length; at += 1) {
          if (admitJob[at] === jobId) forgotten.add(photoKey(admitQueue[at]));
        }
        for (let at = admitHead; at < admitQueue.length; at += 1) {
          const other = jobs.get(admitJob[at]);
          if (other && other.id !== jobId && !isFinished(other)) forgotten.delete(photoKey(admitQueue[at]));
        }
        for (const key of forgotten) if (keys.has(key)) forgotten.delete(key);
        const onStopped = follow.onStopped;
        delete follow.onStopped;
        if (forgotten.size) onStopped(forgotten);
      }
      scheduleRegroup();
      pumpMeasure();
      return;
    }
    if (job.kind === 'edit-best') {
      // Only this batch's waiting background picks leave the queue. Their decisions and picks are untouched.
      const follow = jobPhotos.get(jobId);
      for (const id of follow?.ids ?? []) {
        const rec = byId.get(id);
        if (rec) stopQueuedBatchPick(rec);
      }
      const photos = (follow?.ids ?? []).map((pid) => byId.get(pid)?.photo).filter((p): p is V3Photo => !!p);
      putJob(editReceipt(job, photos, Date.now(), true));
      if (editJobId === jobId) { editJobId = null; editPaused = false; }
    }
  };

  const pauseJob = (jobId: string, paused: boolean) => {
    if (jobId === EDITING_ALL_JOB) {
      editPaused = paused === true;
      changed();
      if (!editPaused) void pumpEdits();
      return;
    }
    const job = jobs.get(jobId);
    if (!job || isFinished(job)) return;
    if (job.kind === 'import') {
      putJob({ ...job, status: paused ? 'paused' : 'running' });
      if (!paused) {
        for (const rec of pausedIntake) if (rec.importId === jobId) {
          pausedIntake.delete(rec);
          intakeChain = intakeChain.then(() => intake(rec)).catch(() => undefined);
        }
        pumpMeasure();
      }
      return;
    }
    if (jobId !== editJobId) return;
    editPaused = paused === true;
    changed();
    if (!editPaused) void pumpEdits();
  };

  const markJobsSeen = () => {
    let any = false;
    for (const [id, job] of jobs) if (isFinished(job) && !job.seen) { jobs.set(id, { ...job, seen: true }); any = true; }
    if (any) changed();
  };

  const dismissJob = (jobId: string) => {
    const job = jobs.get(jobId);
    if (!job || !isFinished(job)) return;
    jobs.delete(jobId);
    jobPhotos.delete(jobId);
    changed();
  };

  const exportPhotosNow = async (
    request: V3ExportRequest, onProgress: (p: V3ExportProgress) => void, signal?: AbortSignal, stopExport?: () => void,
    onStep: (step: V3JobStep | null, part: number) => void = () => undefined,
  ): Promise<V3ExportProgress> => {
    const ids = [...new Set(Array.isArray(request.photoIds) ? request.photoIds : [])];
    const formats = exportFormatsOf(request);
    const cleanFrameOnly = formats.length === 1 && formats[0] === 'full' && !request.framingOverrides;
    // History replaces these values on edit; the request keeps the versions it started with.
    const editsAtSave = new Map<string, V3ExportEdit>();
    for (const id of ids) {
      const supplied = request.editsAtSave?.get(id);
      const rec = byId.get(id);
      const recipe = rec && currentRecipe(rec);
      if (supplied) editsAtSave.set(id, supplied);
      else if (recipe && rec) editsAtSave.set(id, { recipe, framing: currentFraming(rec) });
      else if (rec && cleanFrameOnly) editsAtSave.set(id, { recipe: DEFAULT_EDIT, framing: currentFraming(rec), sourceOnly: true });
    }
    const exportEdit = (rec: Rec): V3ExportEdit => {
      const saved = editsAtSave.get(rec.id);
      if (saved) return saved;
      const prepared = { recipe: currentRecipe(rec) ?? { ...DEFAULT_EDIT }, framing: currentFraming(rec) };
      editsAtSave.set(rec.id, prepared); // also reused if a cloud attempt falls back to this device
      return prepared;
    };
    const progress: V3ExportProgress = { done: 0, total: ids.length, current: null, failed: [], files: [] };
    const route = request.cloud ?? null;
    const tally: V3CloudTally | null = route ? { sent: 0, returned: 0, fellBack: [], copiesDeletedConfirmed: 0, onDevice: 0 } : null;
    const report = () => {
      try { onProgress({ ...progress, failed: [...progress.failed], files: [...files], ...(tally ? { cloud: { ...tally, fellBack: [...tally.fellBack] } } : {}) }); } catch { /* the caller's own error */ }
    };
    const used = new Set<string>();
    const files: V3ExportedFile[] = [];
    const quality = Number.isFinite(request.quality) ? clamp(request.quality, 0.5, 1) : 0.92;
    const format = request.format === 'tiff16' ? 'tiff16' : 'jpeg';
    const stopped = () => signal?.aborted || disposed;
    // Where the caller already chose; else downloads in a browser and, in the desktop app, one folder question.
    let saving: SavingFiles | null = null;
    if (ids.length > 0) {
      try {
        saving = request.saveTo ?? await startSavingFiles();
        if (!saving) stopExport?.(); // The folder question was cancelled: the export ends as stopped, with nothing made.
        // Phone and tablet apps ask where each file goes: a cancelled Save dialog stops the export the same way.
        else if (!request.saveTo && stopExport) saving = stoppingOnDecline(saving, stopExport);
      } catch { /* The chosen folder cannot be written: each photo is reported as not exported. */ }
    }

    /**
     * One device file, made (edited first if it has no edit yet, then developed and exported under the full-size lock)
     * but not saved. Device files are started ahead of the one being saved, up to the develop pool's size (the lock's
     * slots), so their develops run side by side on their own decoder workers; each is still made on its own, so it is
     * the same file, byte for byte. Files are saved, named and reported in the order the device takes them; only the
     * file being saved reports its steps.
     */
    const make = async (rec: Rec, id: string): Promise<Extract<EditReply, { type: 'exported' }>> => {
      const onStepHere = (step: Parameters<typeof onStep>[0], at: number) => { if (current === id) onStep(step, at); };
      // A clean full-size file does not require a fitted review image or an automatic edit.
      if (!editsAtSave.get(id)?.sourceOnly) await developForExport(rec, signal);
      if (signal?.aborted) throw new Error('msgExportCancelled');
      // The base frame (Edit's Frame tab) reaches the export: master16 frames, then edits, as the review does.
      const { recipe, framing } = exportEdit(rec);
      onStepHere('waiting', 0);
      const queuedAt = now();
      // Where the memory holds one more full-size picture (developPool.editBeside), the slot is held for the develop only:
      // this file's edit and encode (one core, in the edit worker) run beside the next photo's develop. Elsewhere the slot
      // is held until the file is made, as before. Either way the file is made on its own, from the same picture.
      const editBeside = developPool?.editBeside === true;
      const openIt = async () => {
        measureSince('v3:lock-wait', queuedAt, { id, forExport: true, lockWaitMs: Math.round(now() - queuedAt) });
        if (signal?.aborted) throw new Error('msgExportCancelled');
        // Room for this full-size picture: full detail kept for a photo nobody is looking at closely goes, and a
        // stage being looked at keeps no unstaged copy beside it.
        if (detail && detail.state === 'ready' && detailActive !== detail.id) dropDetail();
        trimDetailForRoom();
        onStepHere('developing', 0.05);
        return openSource(rec, true, { recoveryEv: detailDevelopEv(rec, recipe) });
      };
      const editIt = (opened: Awaited<ReturnType<typeof openSource>>) => {
        if (signal?.aborted) throw new Error('msgExportCancelled');
        onStepHere('editing', 0.3);
        const whole = holdFor(refinedSubject(rec.photo), rec.photo.exif.focusBox);
        const px = rec.photo.edit.pixels;
        // The formats are planned on the framed picture, so what they hold is moved into the frame's coordinates.
        const hold = framing && px
          ? { subject: boxInFrame(whole.subject, framing, px.width, px.height), focus: boxInFrame(whole.focus, framing, px.width, px.height) }
          : framing ? { subject: null, focus: null } : whole;
        return askEdit(exportLane(), {
          type: 'export', job: (nextJob += 1), source: opened.source, recipe, ...(framing && !isWholeFrame(framing) ? { framing } : {}),
          format, quality, formats, hold,
        }, opened.transfer, EXPORT_TIMEOUT_MS * formats.length, (p) => {
          // The worker's own steps: decoding 0.1, framing and editing 0.3, encoding 0.4 to 1.
          onStepHere(p >= 0.4 ? 'saving' : 'editing', 0.3 + 0.6 * clamp(p, 0, 1));
        });
      };
      const reply = editBeside
        ? await editIt(await runHeavy(HEAVY.exportFile, openIt))
        : await runHeavy(HEAVY.exportFile, async () => editIt(await openIt()));
      if (reply.type !== 'exported') throw new Error('msgExportFailed');
      return reply;
    };
    const exportable = (rec: Rec | undefined): rec is Rec => !!rec && included(rec) && !!saving && rec.photo.stage !== 'unreadable' && rec.kind !== 'unsupported';
    const ahead = new Map<string, Promise<Extract<EditReply, { type: 'exported' }>>>();
    /** Start the next device files (the one about to be saved, then the queue) up to the pool's size. */
    const startAhead = (next: readonly string[]) => {
      // One more when an edit runs beside the develops (editBeside): it waits for the slot while the last file is edited.
      for (const id of next.slice(0, Math.max(1, heavy.slots()) + (developPool?.editBeside ? 1 : 0))) {
        if (ahead.has(id) || stopped()) continue;
        const rec = byId.get(id);
        if (!exportable(rec)) continue;
        const made = make(rec, id);
        made.catch(() => undefined); // its error is reported when its turn to be saved comes
        // When a file settles, a slot is free: start the next files (the pool may also have grown meanwhile).
        void made.finally(() => startAhead([...(current ? [current] : []), ...deviceQueue])).catch(() => undefined);
        ahead.set(id, made);
      }
    };
    /** The device file being saved now. */
    let current: string | null = null;

    /** One photo on this device: the export as it has always been. */
    const deviceOne = async (id: string) => {
      const rec = byId.get(id);
      progress.current = id;
      report();
      if (!rec || !included(rec)) {
        progress.failed.push({ id, message: 'msgPhotoNotFound' });
      } else if (!saving) {
        progress.failed.push({ id, message: 'msgExportFailed' });
      } else if (rec.photo.stage === 'unreadable' || rec.kind === 'unsupported') {
        progress.failed.push({ id, message: rec.photo.problem ?? 'problemCouldNotRead' });
      } else {
        try {
          current = id;
          startAhead([id, ...deviceQueue]);
          if (!ahead.has(id)) ahead.set(id, make(rec, id));
          // Taken off the map only once it has settled, so the start-ahead hook never starts this file a second time.
          const reply = await ahead.get(id)!;
          ahead.delete(id);
          // Stopped while the file was being made (the worker finishes what it began): nothing is saved, so a stopped
          // save never leaves a file behind (P0.6).
          if (stopped()) throw new Error('msgExportCancelled');
          onStep('saving', 0.95);
          for (const out of reply.files) {
            if (stopped()) throw new Error('msgExportCancelled');
            const name = formatFileName(rec.file.name, out.format, format, used, out.width, out.height);
            // The place goes in only when the person turned it on (Settings › Place names; off by default). Camera details
            // are added after it, so the Exif block sits ahead of the XMP one, where Exif readers look for it.
            const placed = await withPlaceXmp(out.file, rec.photo);
            await saving.save(request.cameraDetails ? await withCameraDetails(placed, rec.photo.exif) : placed, name, engineSaveKey(rec.photo.id, out.format));
            files.push({ id, format: out.format, name, width: out.width, height: out.height, fit: out.fit, ...(route ? { place: 'device' as const } : {}) });
            report();
            await pause(DOWNLOAD_GAP_MS);
          }
        } catch (error) {
          ahead.delete(id);
          const key = keyOf(error, 'msgExportFailed');
          progress.failed.push({ id, message: key === 'msgEditTimedOut' ? 'msgExportTimedOut' : key === 'msgEditFailed' ? 'msgExportFailed' : key });
        }
      }
      progress.done += 1;
      onStep(null, 0);
      report();
    };

    // The cloud takes only RAW photos the person confirmed, as one whole-picture file each (other shapes are cut on
    // this device). Everything else, and anything the service cannot do, runs here.
    const confirmed = new Set(route?.photoIds ?? []);
    const cloudIds = route && cleanFrameOnly && saving ? ids.filter((id) => {
      const rec = byId.get(id);
      return rec && included(rec) && confirmed.has(id) && rec.kind === 'raw' && rec.photo.stage !== 'unreadable';
    }) : [];
    const cloudSet = new Set(cloudIds);
    const deviceQueue = ids.filter((id) => !cloudSet.has(id));
    if (tally) tally.onDevice = deviceQueue.length;
    let wake: (() => void) | null = null;
    const nudge = () => { const w = wake; wake = null; w?.(); };
    let cloudLeft = cloudIds.length;

    /** One photo through the service; on any failure it joins the device queue with the service's reason. */
    // The connection is shared with the rest of the hybrid pipeline: once a send fails, the photos still waiting for the
    // service come back to this device at once instead of each waiting for its own failure (providers/connectivity.ts).
    const link = route ? sharedConnectivity(() => route.endpoint) : null;
    const cloudOne = async (id: string) => {
      const rec = byId.get(id)!;
      const back = (reason: string, why: NonNullable<V3CloudTally['lastFallback']> = 'error') => {
        tally!.fellBack.push({ id, name: rec.photo.name, reason }); tally!.lastFallback = why; deviceQueue.push(id); report();
      };
      try {
        if (stopped()) { progress.failed.push({ id, message: 'msgExportCancelled' }); progress.done += 1; return; }
        if (!route!.stillOn()) { back('Cloud processing was switched off in Settings.', 'switched-off'); return; }
        const linkNow = link!.snapshot();
        if (!linkNow.online || linkNow.service === 'unreachable') { back('No connection to the service.', linkNow.online ? linkNow.reason ?? 'offline' : 'offline'); return; }
        if (!editsAtSave.get(id)?.sourceOnly) await developForExport(rec, signal);
        if (stopped()) { progress.failed.push({ id, message: 'msgExportCancelled' }); progress.done += 1; return; }
        const { recipe, framing } = exportEdit(rec);
        const frame = framing && !isWholeFrame(framing) ? framing : undefined;
        if (!route!.stillOn()) { back('Cloud processing was switched off in Settings.', 'switched-off'); return; }
        // A desktop project's linked original is read now (it refuses a file changed on disk since it was added).
        let original: Blob;
        try { original = isLinked(rec.file) ? await rec.file.read() : rec.file; } catch { back('The original could not be read for sending.'); return; }
        progress.current = id;
        tally!.sent += 1;
        report();
        let answer: Awaited<ReturnType<typeof processOnService>>;
        try {
          answer = await processOnService(route!.endpoint, route!.service, {
            header: { kind: 'export', recipe, output: { format, longEdge: null, quality }, ...(frame ? { framing: frame } : {}) }, original,
          }, { token: route!.token ?? null, signal });
        } catch (error) {
          const failure = error as ServiceError & { keptNoCopy?: boolean };
          if (failure?.reached === false) tally!.sent -= 1;
          if (failure?.keptNoCopy) tally!.copiesDeletedConfirmed += 1;
          if (stopped()) { progress.failed.push({ id, message: 'msgExportCancelled' }); progress.done += 1; return; }
          const why = failureReason(error, link!.snapshot().online);
          link!.reportFailure(why);
          back(error instanceof Error ? error.message : 'The service could not process this file.', why);
          return;
        }
        link!.reportSuccess();
        hybridLedger.record('export', 'cloud');
        if (answer.keptNoCopy) tally!.copiesDeletedConfirmed += 1;
        const { width, height } = answer.facts;
        const name = formatFileName(rec.file.name, 'full', format, used, width, height);
        const made = await withPlaceXmp(new Blob([answer.bytes as BlobPart], { type: format === 'tiff16' ? 'image/tiff' : 'image/jpeg' }), rec.photo);
        await saving!.save(request.cameraDetails ? await withCameraDetails(made, rec.photo.exif) : made, name, engineSaveKey(rec.photo.id, 'full'));
        files.push({ id, format: 'full', name, width, height, fit: 'whole', place: 'cloud' });
        tally!.returned += 1;
        progress.done += 1;
        mark('v3:cloud-export', { id, route: answer.route, sendMs: answer.sendMs });
        if (answer.route === 'two-step') { try { route!.onSent?.(answer.sentBytes, answer.sendMs); } catch { /* the caller's own error */ } }
        report();
        await pause(DOWNLOAD_GAP_MS);
      } catch (error) {
        back(error instanceof Error && error.message.length < 200 ? error.message : 'The service could not process this file.');
      } finally {
        cloudLeft -= 1;
        nudge();
      }
    };

    report();
    const cloudDone = route && cloudIds.length
      ? inLanes(cloudIds, serviceLanes(route.service), cloudOne, stopped)
      : Promise.resolve();
    // This device works through its own photos while the service works on the rest, then on anything that came back.
    for (;;) {
      const id = deviceQueue.shift();
      if (id !== undefined) {
        if (stopped()) {
          for (const rest of [id, ...deviceQueue.splice(0)]) { progress.failed.push({ id: rest, message: 'msgExportCancelled' }); progress.done += 1; }
          continue;
        }
        await deviceOne(id);
        if (route) {
          const fell = tally!.fellBack.some((f) => f.id === id);
          hybridLedger.record('export', 'device', fell ? tally!.lastFallback ?? 'error' : null);
        }
        continue;
      }
      if (cloudLeft <= 0 || stopped()) break;
      await new Promise<void>((resolve) => { wake = resolve; });
    }
    await cloudDone;
    for (const rest of deviceQueue.splice(0)) { progress.failed.push({ id: rest, message: 'msgExportCancelled' }); progress.done += 1; }
    // Photos never started because the export was stopped.
    for (const id of cloudIds) {
      if (!files.some((f) => f.id === id) && !progress.failed.some((f) => f.id === id) && !tally!.fellBack.some((f) => f.id === id)) {
        progress.failed.push({ id, message: 'msgExportCancelled' }); progress.done += 1;
      }
    }
    progress.current = null;
    if (saving) progress.savedTo = saving.where;
    report();
    return { ...progress, failed: [...progress.failed], files: [...files], ...(tally ? { cloud: { ...tally, fellBack: [...tally.fellBack] } } : {}) };
  };

  // ---------------------------------------------------------------- clear and dispose

  const forgetAll = () => {
    if (regionOpen) { regionOpen = null; void closeRegionDevelop(); }
    pipeline.clear();
    inPipeline.clear();
    if (pipelineResume) { clearTimeout(pipelineResume); pipelineResume = null; }
    for (const rec of recs) { rec.importStop?.abort(); if (rec.renderTimer) clearTimeout(rec.renderTimer); if (rec.redevelopTimer) clearTimeout(rec.redevelopTimer); closeBitmap(rec.exact); rec.exact = null; }
    recoverySeeds.clear();
    leaveUpgrade();
    // Exports stop after the current file; running jobs end as stopped; receipts of finished ones go with the session.
    for (const stop of exportStops.values()) stop.abort();
    jobs.clear();
    jobPhotos.clear();
    editJobId = null;
    editPaused = false;
    focusId = null;
    detailActive = null;
    dropDetail();
    for (const run of running.values()) clearTimeout(run.timer);
    running.clear();
    measureQueue.length = 0;
    measureAhead.clear();
    headAhead.clear();
    pausedIntake.clear();
    editQueue.length = 0;
    // A measure worker still busy on a forgotten photo is stopped and replaced, so a new photo never shares it with an
    // orphaned (perhaps stalled) job. The edit worker drops its working copies.
    for (let index = 0; index < slots.length; index += 1) {
      const slot = slots[index];
      if (slot.job === null) continue;
      slot.job = null;
      slot.worker.terminate();
      slots[index] = startSlot();
    }
    for (const lane of Object.values(lanes)) lane.worker?.postMessage({ type: 'forget' } satisfies EditJob);
    recs.length = 0;
    admitQueue.length = 0;
    admitJob.length = 0;
    admitHead = 0;
    if (admitTimer) { clearTimeout(admitTimer); admitTimer = null; }
    arrivingCount = 0;
    firstMeasuredMarked = false;
    byId.clear();
    keys.clear();
    lastPick = null;
    forgetScreens();
    revokeAll();
    if (regroupTimer) { clearTimeout(regroupTimer); regroupTimer = null; }
  };

  const clear = () => {
    void store.flush();
    void measureCache.flush();
    forgetAll();
    changed();
  };

  const dispose = () => {
    if (disposed) return;
    stopPrewarmListening();
    void store.flush();
    if (regionOpen) { regionOpen = null; void closeRegionDevelop(); }
    void measureCache.flush();
    for (const slot of slots) slot.worker.terminate();
    slots.length = 0;
    forgetAll();
    disposed = true;
    if (memoryTimer) { clearInterval(memoryTimer); memoryTimer = null; }
    if (measureResume) { clearTimeout(measureResume); measureResume = null; }
    stopScreenWorker();
    failLane('foreground', 'msgEditFailed');
    failLane('background', 'msgEditFailed');
    if (notifyTimer) clearTimeout(notifyTimer);
    if (notifyFrame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(notifyFrame);
    notifyScheduled = false;
    listeners.clear();
    store.close();
    measureCache.close();
    pipeline.dispose();
    pipelineCache.close();
  };

  const api: V3Engine = {
    snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    retryPhotoSave: store.flush,
    setBackupProject,
    projectPhotoRemoval,
    setRemovedPhotoKeys,
    backupProject,
    addFiles,
    clear,
    setDecision,
    setRating,
    setTags,
    pick,
    setPicked,
    suggestedCount,
    editPicks,
    editNow,
    autoEdit,
    setEditRoute,
    developPool: () => (developPool ? { size: developPool.size, memoryFrom: developPool.memoryFrom, running: heavy.taken() } : null),
    updateRecipe,
    setStrength,
    undo,
    redo,
    resetEdit,
    exportPhotos,
    setAutoPart,
    useBetterSubject,
    setAutoParts,
    setFraming,
    setMasks,
    setHeal,
    copyEditTo,
    setSubjectNames,
    makeCopy,
    mergeSource,
    addMade,
    removeMade,
    proxy,
    screenPreview,
    asShotWhite,
    focusCrop,
    detailTiles,
    cancelDetail,
    exactBitmap,
    setInteracting,
    setFocus,
    setCullAhead,
    startExport,
    prepareForExport,
    exportNow: (request: V3ExportRequest, onProgress: (p: V3ExportProgress) => void, signal?: AbortSignal) => exportPhotosNow(request, onProgress, signal),
    startTask,
    stopJob,
    pauseJob,
    markJobsSeen,
    dismissJob,
    dispose,
  };
  exposeForSpeedSpec(api, () => developCount, laneReadout);
  return api;
}

/**
 * tests/v3-speed.spec.ts drives the engine directly to time it. Only with `?v3speed=1` in the address: the engine is
 * then reachable as `window.__inflightV3`. Nothing else reads it and an ordinary visit never has it. `lanes()` there
 * reads the core budget live (reserve, foreground, import, measure workers, pipeline tasks, tone helpers, activity).
 */
function exposeForSpeedSpec(api: V3Engine, develops: () => number, lanes: () => unknown): void {
  if (!speedSpecOn()) return;
  (globalThis as unknown as { __inflightV3?: unknown }).__inflightV3 = { engine: api, develops, lanes };
}

/** `?v3speed=1` is in the address (never on an ordinary visit). */
function speedSpecOn(): boolean {
  try {
    return typeof location !== 'undefined' && /[?&]v3speed=1(&|$)/.test(location.search);
  } catch { return false; /* no location: not a page */ }
}
