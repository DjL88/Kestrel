/**
 * The InFlight V3 engine: everything behind `V3Engine` (src/v3/contract.ts). Files in, measured by a pool of module
 * workers (classical maths, no model), grouped and tiered, picked with variety, developed one at a time from the RAW
 * sensor data at 16 bits, edited automatically in the edit worker, reviewed with Undo, and exported as downloads.
 *
 * Originals are only read. At most one full-size 16-bit picture exists at a time: every develop (edit or export) runs
 * under one lock, and the developed buffer is handed straight to the edit worker, which lets it go after shrinking.
 */
import type {
  V3AutoResult, V3Decision, V3EditState, V3Engine, V3Exif, V3ExportedFile, V3ExportProgress, V3ExportRequest, V3Kind, V3Photo,
  V3PickRequest, V3PickSummary, V3Snapshot,
} from '../contract';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { burstExtras, groupShoot, type GroupInput } from '../../core/cullGrouping';
import { bestScoreCut, choosePicks, suggestedPickCount, tierFor, type PickItem } from '../../core/shootPicks';
import { pairCaptures } from '../../core/capturePairs';
import { extractRawPreview } from '../../core/nefPreview';
import { developRaw16InBrowser, RawDevelopTimedOut, webRawAvailable } from '../../providers/rawWasm';
import { decodeHeifForDisplay } from '../../providers/heifDecode';
import {
  clamp, countsOf, detectKind, editOrder, kindFromName, mergeManual, originalLook, patchKey, patchRecipe,
  photoKey, poolSize, recipeWithStrength, UndoHistory, type EditStep, type PersistedPhoto,
} from './helpers';
import { openPhotoStore } from './persistence';
import { downloadBlob, DOWNLOAD_GAP_MS, exportFormatsOf, pause } from './export';
import { formatFileName, holdFor } from './formats';
import type { EditJob, EditReply, EditSource, MeasureJob, MeasureReply } from './protocol';

const HEAD_BYTES = 64;
/** Admitting chosen files: at least this many per slice, then until the slice has taken this long (see addFiles). */
const ADMIT_MIN_FILES = 16;
const ADMIT_SLICE_MS = 8;
const REGROUP_DELAY_MS = 300;
const RENDER_DELAY_MS = 120;
const MEASURE_TIMEOUT_MS = 60_000;
const DEVELOP_TIMEOUT_MS = 240_000;
const ANALYSE_TIMEOUT_MS = 180_000;
const RENDER_TIMEOUT_MS = 120_000;
const EXPORT_TIMEOUT_MS = 600_000;

interface Rec {
  id: string;
  file: File;
  key: string;
  order: number;
  kind: V3Kind;
  photo: V3Photo;
  history: UndoHistory<EditStep> | null;
  /** Strength of the automatic edit behind the current recipe. */
  strength: number;
  /** A recipe from an earlier session, shown until the photo is edited here, and its hand changes. */
  restoredRecipe: PhotoEdit | null;
  restoredManual: Partial<PhotoEdit> | undefined;
  /** A picked photo whose recipe came back from an earlier session: it is edited again once it has been measured. */
  editRestored: boolean;
  /** A RAW with no preview inside has been developed from its sensor data for measuring (tried once). */
  sensorMeasureTried: boolean;
  touched: { decision: boolean; rating: boolean; picked: boolean; edit: boolean };
  renderTimer: ReturnType<typeof setTimeout> | null;
  renderSeq: number;
}

const emptyEdit = (): V3EditState => ({
  status: 'none', progress: 0, auto: null, recipe: null, strength: 1, beforeUrl: null, afterUrl: null, maskUrl: null,
  fromSensor: false, pixels: null, message: null,
});

/**
 * A user-timing mark for the large-import benchmark (tests/v3-scale.spec.ts with scripts/v3/scale-fixtures.mjs). Marks are
 * cheap, stay in this page and are read by nothing else; a browser without user timing simply has none.
 */
function mark(name: string, detail?: unknown): void {
  try {
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') performance.mark(name, detail === undefined ? undefined : { detail });
  } catch { /* user timing is optional */ }
}

/** An i18n key carried by an error, or the fallback. */
function keyOf(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return /^(msg|problem)[A-Z][A-Za-z0-9]*$/.test(message) ? message : fallback;
}

export function createV3Engine(): V3Engine {
  const recs: Rec[] = [];
  const byId = new Map<string, Rec>();
  const keys = new Map<string, Rec>();
  const listeners = new Set<() => void>();
  const store = openPhotoStore();
  const canDevelopRaw = webRawAvailable();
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
    const photos = recs.map((rec) => rec.photo);
    const counts = countsOf(photos);
    current = { photos, counts, importing: counts.arriving > 0 || admitting() > 0, lastPick, canDevelopRaw, canDecodeHeic };
    return current;
  };

  /** Photos still arriving (not yet measured or found unreadable), for the benchmark's marks. */
  let arrivingCount = 0;
  let firstMeasuredMarked = false;

  const setPhoto = (rec: Rec, patch: Partial<V3Photo>) => {
    const was = rec.photo.stage;
    rec.photo = { ...rec.photo, ...patch };
    if (was === 'arriving' && rec.photo.stage !== 'arriving') {
      arrivingCount = Math.max(0, arrivingCount - 1);
      if (rec.photo.stage === 'measured' && !firstMeasuredMarked) { firstMeasuredMarked = true; mark('v3:measured-first'); }
      if (arrivingCount === 0 && admitting() === 0) mark('v3:measured-all', { total: recs.length });
    }
    changed();
  };

  const setEdit = (rec: Rec, patch: Partial<V3EditState>) => {
    rec.photo = { ...rec.photo, edit: { ...rec.photo.edit, ...patch } };
    changed();
  };

  const live = (rec: Rec) => !disposed && byId.get(rec.id) === rec;

  // ---------------------------------------------------------------- object URLs

  const urls = new Set<string>();
  const urlFor = (blob: Blob) => { const url = URL.createObjectURL(blob); urls.add(url); return url; };
  const revoke = (url: string | null) => { if (url && urls.delete(url)) URL.revokeObjectURL(url); };
  const revokeAll = () => { for (const url of urls) URL.revokeObjectURL(url); urls.clear(); };

  // ---------------------------------------------------------------- persistence

  const currentRecipe = (rec: Rec): PhotoEdit | null => rec.history?.present.recipe ?? rec.restoredRecipe;
  const currentManual = (rec: Rec): Partial<PhotoEdit> | undefined => (rec.history ? rec.history.present.manual : rec.restoredManual);

  const persist = (rec: Rec) => {
    if (disposed) return;
    const value: PersistedPhoto = {
      decision: rec.photo.decision, rating: rec.photo.rating, picked: rec.photo.picked,
      recipe: currentRecipe(rec), strength: rec.strength,
    };
    const manual = currentManual(rec);
    if (manual && Object.keys(manual).length) value.manual = manual;
    store.write(rec.key, value);
  };

  const restore = async (rec: Rec) => {
    const saved = await store.read(rec.key);
    if (!saved || !live(rec)) return;
    const patch: Partial<V3Photo> = {};
    if (!rec.touched.decision) patch.decision = saved.decision;
    if (!rec.touched.rating) patch.rating = saved.rating;
    if (!rec.touched.picked) patch.picked = saved.picked && saved.decision !== 'reject';
    if (!rec.touched.edit && !rec.history && saved.recipe) {
      rec.restoredRecipe = saved.recipe;
      rec.restoredManual = saved.manual;
      rec.strength = saved.strength;
      patch.edit = { ...rec.photo.edit, recipe: saved.recipe, strength: saved.strength };
      rec.editRestored = true;
    }
    setPhoto(rec, patch);
    if (patch.decision !== undefined || patch.rating !== undefined) scheduleRegroup();
    editRestoredPick(rec);
  };

  /** A pick that came back with its recipe from an earlier session is rendered again once it has been measured. */
  const editRestoredPick = (rec: Rec) => {
    if (!rec.editRestored || !live(rec) || rec.photo.stage === 'arriving') return;
    if (rec.photo.stage !== 'measured' || rec.touched.edit) { rec.editRestored = false; return; }
    if (!rec.photo.picked) return; // not a pick now: edited if it is picked again by hand
    rec.editRestored = false;
    if (waitingForEdit(rec)) queueEdit(rec, false);
  };

  // ---------------------------------------------------------------- measure pool

  interface Slot { worker: Worker; job: number | null }
  interface Running { rec: Rec; slot: Slot; timer: ReturnType<typeof setTimeout> }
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
    slot.worker.terminate();
    if (index >= 0 && !disposed) slots[index] = startSlot();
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

  const applyMeasure = (rec: Rec, reply: MeasureReply) => {
    if (reply.type === 'measured') {
      if (rec.kind === 'heic') canDecodeHeic = true;
      setPhoto(rec, { stage: 'measured', exif: reply.exif, measures: reply.measures, thumbUrl: urlFor(reply.thumb), problem: null });
    } else {
      if (rec.kind === 'heic' && reply.problem === 'problemHeicNotSupported' && canDecodeHeic === null) canDecodeHeic = false;
      setPhoto(rec, { stage: 'unreadable', exif: reply.exif, problem: reply.problem });
    }
    scheduleRegroup();
    editRestoredPick(rec);
  };

  /**
   * A RAW with no embedded preview, measured from a picture developed from its sensor data. The develop is full size,
   * so it runs under the one-at-a-time lock, which is held until a measure worker of its own has shrunk the picture.
   */
  const measureFromSensor = (rec: Rec, exif: V3Exif) => runHeavy(async () => {
    if (!live(rec)) return;
    let reply: MeasureReply;
    try {
      const sensor = await developRaw16InBrowser(rec.file, { timeoutMs: DEVELOP_TIMEOUT_MS });
      if (!live(rec)) return;
      reply = await measureOnce({ type: 'measure', job: (nextJob += 1), file: rec.file, name: rec.file.name, kind: rec.kind, sensor }, [sensor]);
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

  const dispatch = async (slot: Slot, rec: Rec) => {
    const job = (nextJob += 1);
    slot.job = job;
    let picture: Blob | undefined;
    if (rec.kind === 'heic') {
      try {
        picture = await decodeHeifForDisplay(rec.file);
      } catch {
        slot.job = null;
        if (canDecodeHeic === null) canDecodeHeic = false;
        if (live(rec)) { setPhoto(rec, { stage: 'unreadable', problem: 'problemHeicNotSupported' }); scheduleRegroup(); }
        pumpMeasure();
        return;
      }
    }
    if (!live(rec) || slot.job !== job) { if (slot.job === job) slot.job = null; pumpMeasure(); return; }
    const timer = setTimeout(() => { if (slot.job === job) failSlot(slot, 'problemMeasureTimedOut'); }, MEASURE_TIMEOUT_MS);
    running.set(job, { rec, slot, timer });
    const message: MeasureJob = { type: 'measure', job, file: rec.file, name: rec.file.name, kind: rec.kind, ...(picture ? { picture } : {}) };
    slot.worker.postMessage(message);
  };

  const pumpMeasure = () => {
    if (disposed) return;
    while (measureQueue.length) {
      if (slots.length < poolSize(typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined)) slots.push(startSlot());
      const slot = slots.find((candidate) => candidate.job === null);
      if (!slot) return;
      const rec = measureQueue.shift() as Rec;
      if (!live(rec) || rec.photo.stage !== 'arriving') continue;
      void dispatch(slot, rec);
    }
  };

  // ---------------------------------------------------------------- intake

  let intakeChain: Promise<void> = Promise.resolve();

  const intake = async (rec: Rec) => {
    if (!live(rec)) return;
    let head: Uint8Array | null = null;
    try {
      head = new Uint8Array(await rec.file.slice(0, HEAD_BYTES).arrayBuffer());
    } catch {
      head = null;
    }
    if (!live(rec)) return;
    const kind = detectKind(rec.file.name, head);
    rec.kind = kind;
    if (head === null) { setPhoto(rec, { kind, stage: 'unreadable', problem: 'problemCouldNotRead' }); scheduleRegroup(); return; }
    if (kind === 'unsupported') { setPhoto(rec, { kind, stage: 'unreadable', problem: 'problemUnsupportedFormat' }); scheduleRegroup(); return; }
    if (kind !== rec.photo.kind) setPhoto(rec, { kind });
    measureQueue.push(rec);
    pumpMeasure();
  };

  /**
   * Files chosen but not yet admitted. Admitting one asks the browser for its size and date (a file-system look-up on
   * the page's own thread: about 0.75 ms each, 1.5 s for 2,000 files), so files are admitted in short slices: the first
   * photos go to the measure workers at once and the page keeps drawing. Every file is admitted, in the order chosen.
   */
  const admitQueue: File[] = [];
  let admitHead = 0;
  let admitTimer: ReturnType<typeof setTimeout> | null = null;
  const admitting = () => admitQueue.length - admitHead;

  const addFiles = (files: readonly File[]) => {
    if (disposed) return;
    mark('v3:add', { files: files.length });
    for (const file of files) admitQueue.push(file);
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
      admitOne(admitQueue[admitHead]);
      admitHead += 1;
      admitted += 1;
    }
    if (admitHead >= admitQueue.length) { admitQueue.length = 0; admitHead = 0; }
    else admitTimer = setTimeout(admitSlice, 0);
    changed();
  };

  const admitOne = (file: File) => {
    const key = photoKey(file);
    if (keys.has(key)) return; // the same file twice in one session is one photo
    const id = `p${(nextId += 1)}`;
    const photo: V3Photo = {
      id, name: file.name, size: file.size, kind: kindFromName(file.name), stage: 'arriving', exif: {},
      thumbUrl: null, measures: null, groupId: id, groupRank: 0, groupSize: 1, scene: 0, tier: null,
      decision: null, rating: 0, picked: false, edit: emptyEdit(), problem: null,
    };
    const rec: Rec = {
      id, file, key, order: (nextOrder += 1), kind: photo.kind, photo, history: null, strength: 1, restoredRecipe: null,
      restoredManual: undefined, editRestored: false, sensorMeasureTried: false,
      touched: { decision: false, rating: false, picked: false, edit: false }, renderTimer: null, renderSeq: 0,
    };
    recs.push(rec);
    arrivingCount += 1;
    byId.set(id, rec);
    keys.set(key, rec);
    void restore(rec);
    intakeChain = intakeChain.then(() => intake(rec)).catch(() => undefined);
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
  const capturePairs = () => pairCaptures(recs.filter((rec) => rec.photo.stage !== 'unreadable').map((rec) => {
    const where = (rec.file as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
    return { id: rec.id, name: rec.file.name, folder: where.includes('/') ? where.slice(0, where.lastIndexOf('/')) : '', ...(rec.photo.exif.takenAt !== undefined ? { takenAt: rec.photo.exif.takenAt } : {}) };
  }));

  const regroup = () => {
    const pairs = capturePairs();
    const measured = recs.filter((rec) => rec.photo.stage === 'measured' && rec.photo.measures && !pairs.has(rec.id));
    const inputs: GroupInput[] = measured.map((rec) => {
      const m = rec.photo.measures!;
      const camera = [rec.photo.exif.make, rec.photo.exif.model].filter((part) => typeof part === 'string' && part.trim()).join(' ');
      return {
        id: rec.id, order: rec.order, ...(rec.photo.exif.takenAt !== undefined ? { takenAt: rec.photo.exif.takenAt } : {}),
        ...(camera ? { camera } : {}), dhash: m.dhash, meanLab: m.meanLab, score: m.score,
        decision: rec.photo.decision, rating: rec.photo.rating,
        // [cull-real-photos] subject detail, the sky-robust hash mask and where the subject is (optional measures extras).
        ...burstExtras(m as { subjectDetail?: unknown; dhashMask?: unknown; focusWindow?: unknown }),
      };
    });
    let places: Map<string, { groupId: string; groupRank: number; groupSize: number; scene: number }>;
    try {
      places = groupShoot(inputs);
    } catch {
      places = new Map();
    }
    const bestCut = bestScoreCut(inputs.filter((input) => places.get(input.id)?.groupRank === 0).map((input) => input.score), inputs.length);
    for (const rec of recs) {
      const partner = pairs.get(rec.id);
      const own = places.get(partner ?? rec.id);
      const place = own ? { groupId: own.groupId, groupRank: own.groupRank, groupSize: own.groupSize, scene: own.scene } : { groupId: rec.id, groupRank: 0, groupSize: 1, scene: 0 };
      // The camera JPEG of a pair shows its RAW's tier (the same shot), never one of its own.
      const judged = partner ? byId.get(partner)?.photo : rec.photo;
      const tier = own && judged?.measures && judged.stage === 'measured' ? tierFor(judged.measures.score, place.groupRank, bestCut)
        : !partner && rec.photo.measures && rec.photo.stage === 'measured' ? tierFor(rec.photo.measures.score, place.groupRank, bestCut) : null;
      const p = rec.photo;
      if (p.groupId !== place.groupId || p.groupRank !== place.groupRank || p.groupSize !== place.groupSize || p.scene !== place.scene || p.tier !== tier) {
        setPhoto(rec, { ...place, tier });
      }
    }
    if (arrivingCount === 0 && admitting() === 0) mark('v3:grouped', groupSummary());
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

  const pick = (request: V3PickRequest): V3PickSummary => {
    const pairs = capturePairs(); // [cull-real-photos] the camera JPEG of a RAW + JPEG pair is never picked as well
    const items: PickItem[] = recs
      .filter((rec) => rec.photo.stage === 'measured' && rec.photo.measures && !pairs.has(rec.id))
      .map((rec) => ({
        id: rec.id, order: rec.order, score: rec.photo.measures!.score, decision: rec.photo.decision, rating: rec.photo.rating,
        groupId: rec.photo.groupId, groupRank: rec.photo.groupRank, scene: rec.photo.scene,
        ...(rec.photo.exif.takenAt !== undefined ? { takenAt: rec.photo.exif.takenAt } : {}),
      }));
    const count = Number.isFinite(request.count) ? Math.max(0, Math.round(request.count)) : 0;
    const { ids, summary } = choosePicks(items, { count, spreadBursts: request.spreadBursts !== false, spreadScenes: request.spreadScenes !== false });
    const chosen = new Set(ids);
    for (const rec of recs) {
      const picked = chosen.has(rec.id);
      rec.touched.picked = true;
      if (rec.photo.picked !== picked) {
        setPhoto(rec, { picked });
        if (!picked) unqueue(rec);
        persist(rec);
      }
    }
    lastPick = { ...summary };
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
  };

  const suggestedCount = () => suggestedPickCount(recs.filter((rec) => rec.photo.stage !== 'unreadable').length);

  // ---------------------------------------------------------------- edit worker

  interface Waiting { resolve: (reply: EditReply) => void; reject: (error: Error) => void; onStarted: () => void; onProgress?: (progress: number) => void }
  let editWorker: Worker | null = null;
  const editWaiting = new Map<number, Waiting>();

  const failEditWorker = (key: string) => {
    editWorker?.terminate();
    editWorker = null;
    const waiting = [...editWaiting.values()];
    editWaiting.clear();
    for (const wait of waiting) wait.reject(new Error(key));
    // Its working copies are gone: photos already reviewed are developed again on their next change.
  };

  const ensureEditWorker = (): Worker => {
    if (editWorker) return editWorker;
    const worker = new Worker(new URL('./editWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<EditReply>) => {
      const reply = event.data;
      const wait = editWaiting.get(reply.job);
      if (!wait) return;
      if (reply.type === 'started') { wait.onStarted(); return; }
      if (reply.type === 'progress') { wait.onProgress?.(reply.progress); return; }
      editWaiting.delete(reply.job);
      if (reply.type === 'error') wait.reject(new Error(reply.message));
      else wait.resolve(reply);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      if (editWorker === worker) failEditWorker('msgEditFailed');
    };
    editWorker = worker;
    return worker;
  };

  const askEdit = (job: EditJob & { job: number }, transfer: Transferable[], timeoutMs: number, onProgress?: (progress: number) => void): Promise<EditReply> => {
    if (disposed) return Promise.reject(new Error('msgEditFailed'));
    const worker = ensureEditWorker();
    return new Promise<EditReply>((resolve, reject) => {
      // The time limit starts when the worker begins this job, never while it only waits behind a long export or
      // analyse. A job that has started and stalls blocks every later one in the worker's queue: start afresh.
      let timer: ReturnType<typeof setTimeout> | null = null;
      const done = () => { if (timer) { clearTimeout(timer); timer = null; } };
      editWaiting.set(job.job, {
        resolve: (value) => { done(); resolve(value); },
        reject: (error) => { done(); reject(error); },
        onStarted: () => {
          if (timer) return;
          timer = setTimeout(() => {
            timer = null;
            if (editWaiting.has(job.job) && editWorker === worker) failEditWorker('msgEditTimedOut');
          }, timeoutMs);
        },
        onProgress,
      });
      worker.postMessage(job, transfer);
    });
  };

  // ---------------------------------------------------------------- the one-at-a-time lock for full-size pictures

  let heavy: Promise<unknown> = Promise.resolve();
  const runHeavy = <T>(work: () => Promise<T>): Promise<T> => {
    const result = heavy.then(work, work);
    heavy = result.catch(() => undefined);
    return result;
  };

  /** The full-size picture for an edit or an export, and whether it came from the sensor. */
  const openSource = async (rec: Rec, forExport: boolean): Promise<{ source: EditSource; transfer: Transferable[]; fromSensor: boolean; message: string | null }> => {
    if (rec.kind === 'raw') {
      if (canDevelopRaw) {
        try {
          // The limit counts from when the decoder starts this file; a develop that runs past it is stopped, so the
          // next file gets a fresh decoder rather than waiting behind it.
          const buffer = await developRaw16InBrowser(rec.file, { timeoutMs: DEVELOP_TIMEOUT_MS }).catch((error: unknown) => {
            throw error instanceof RawDevelopTimedOut ? new Error('msgDevelopTimedOut') : error;
          });
          return { source: { buffer }, transfer: [buffer], fromSensor: true, message: null };
        } catch (error) {
          // An export is never made from the camera's embedded preview: it says the RAW could not be developed.
          if (forExport) throw new Error(keyOf(error, '') === 'msgDevelopTimedOut' ? 'msgDevelopTimedOut' : 'msgExportRawFailed');
        }
      } else if (forExport) {
        throw new Error('msgExportNeedsRawDecoder');
      }
      // Review only: the camera's embedded JPEG, said plainly (fromSensor false).
      const preview = await extractRawPreview(rec.file).catch(() => null);
      if (!preview) throw new Error('msgRawDevelopFailed');
      return { source: { picture: preview }, transfer: [], fromSensor: false, message: 'msgEditingPreviewNotRaw' };
    }
    if (rec.kind === 'heic') {
      try {
        return { source: { picture: await decodeHeifForDisplay(rec.file) }, transfer: [], fromSensor: false, message: null };
      } catch {
        throw new Error('problemHeicNotSupported');
      }
    }
    return { source: { picture: rec.file }, transfer: [], fromSensor: false, message: null };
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

  const editOne = async (rec: Rec) => {
    if (!live(rec)) return;
    const wasRaw = rec.kind === 'raw';
    setEdit(rec, { status: wasRaw ? 'developing' : 'editing', progress: 0, message: null });
    let opened;
    try {
      opened = await openSource(rec, false);
    } catch (error) {
      if (live(rec)) setEdit(rec, { status: 'failed', progress: 0, message: keyOf(error, 'msgRawDevelopFailed') });
      return;
    }
    if (!live(rec)) return;
    setEdit(rec, { status: 'editing', progress: 0.2 });
    const job = (nextJob += 1);
    const base: EditStep | null = rec.history?.present
      ?? (rec.restoredRecipe ? { recipe: rec.restoredRecipe, strength: rec.strength, manual: rec.restoredManual } : null);
    let reply: EditReply;
    try {
      reply = await askEdit({
        type: 'analyse', job, id: rec.id, source: opened.source, iso: rec.photo.exif.iso, focusBox: rec.photo.exif.focusBox ?? null,
        recipe: base?.recipe ?? null, strength: base?.strength ?? 1,
      }, opened.transfer, ANALYSE_TIMEOUT_MS, (progress) => { if (live(rec)) setEdit(rec, { progress: 0.2 + 0.8 * progress }); });
    } catch (error) {
      if (live(rec)) setEdit(rec, { status: 'failed', progress: 0, message: keyOf(error, 'msgEditFailed') });
      return;
    }
    if (reply.type !== 'analysed') {
      if (live(rec)) setEdit(rec, { status: 'failed', progress: 0, message: 'msgEditFailed' });
      return;
    }
    if (!live(rec)) return;
    const old = rec.photo.edit;
    revoke(old.beforeUrl); revoke(old.afterUrl); revoke(old.maskUrl);
    if (!rec.history) rec.history = new UndoHistory<EditStep>({ recipe: reply.recipe, strength: base?.strength ?? 1, manual: base?.manual });
    rec.strength = rec.history.present.strength;
    rec.restoredRecipe = null;
    rec.restoredManual = undefined;
    const auto: V3AutoResult = reply.auto;
    setEdit(rec, {
      status: auto.verdict === 'left-as-shot' ? 'left-as-shot' : 'ready', progress: 1, auto, recipe: rec.history.present.recipe, strength: rec.strength,
      beforeUrl: urlFor(reply.before), afterUrl: urlFor(reply.after), maskUrl: reply.mask ? urlFor(reply.mask) : null,
      fromSensor: opened.fromSensor, pixels: reply.pixels, message: opened.message,
    });
    persist(rec);
    // A change made while it was developing: show it now.
    if (JSON.stringify(rec.history.present.recipe) !== JSON.stringify(reply.recipe)) scheduleRender(rec);
  };

  const pumpEdits = async () => {
    if (pumping) return;
    pumping = true;
    try {
      while (editQueue.length && !disposed) {
        const rec = byId.get(editQueue.shift() as string);
        if (!rec || rec.photo.edit.status !== 'queued') continue;
        await runHeavy(() => editOne(rec));
      }
    } finally {
      pumping = false;
    }
  };

  const queueEdit = (rec: Rec, front: boolean) => {
    const at = editQueue.indexOf(rec.id);
    if (at >= 0) editQueue.splice(at, 1);
    if (front) editQueue.unshift(rec.id); else editQueue.push(rec.id);
    if (rec.photo.edit.status !== 'queued') setEdit(rec, { status: 'queued', progress: 0, message: null });
    void pumpEdits();
  };

  const editable = (rec: Rec) => rec.photo.stage !== 'unreadable' && rec.photo.kind !== 'unsupported';
  const waitingForEdit = (rec: Rec) => rec.photo.edit.status === 'none' || rec.photo.edit.status === 'failed';

  const editPicks = () => {
    const picks = recs.filter((rec) => rec.photo.picked && editable(rec) && waitingForEdit(rec));
    const order = (id: string) => byId.get(id)?.order ?? 0;
    for (const id of editOrder(picks.map((rec) => rec.photo), order)) queueEdit(byId.get(id) as Rec, false);
  };

  const editNow = (id: string) => {
    const rec = byId.get(id);
    if (!rec || !editable(rec)) return;
    const status = rec.photo.edit.status;
    if (status === 'developing' || status === 'editing' || status === 'ready' || status === 'left-as-shot') return;
    queueEdit(rec, true);
  };

  // ---------------------------------------------------------------- review changes, Undo

  const scheduleRender = (rec: Rec) => {
    if (rec.renderTimer) clearTimeout(rec.renderTimer);
    if (!rec.photo.edit.afterUrl) return; // nothing on screen yet: the edit itself will render the current recipe
    rec.renderTimer = setTimeout(() => { rec.renderTimer = null; void renderNow(rec); }, RENDER_DELAY_MS);
  };

  const renderNow = async (rec: Rec) => {
    if (!live(rec) || !rec.history) return;
    const seq = (rec.renderSeq += 1);
    const recipe = rec.history.present.recipe;
    let reply: EditReply;
    try {
      reply = await askEdit({ type: 'render', job: (nextJob += 1), id: rec.id, recipe }, [], RENDER_TIMEOUT_MS);
    } catch (error) {
      if (live(rec) && seq === rec.renderSeq) setEdit(rec, { message: keyOf(error, 'msgEditFailed') });
      return;
    }
    if (!live(rec) || seq !== rec.renderSeq) return;
    if (reply.type === 'rendered') {
      revoke(rec.photo.edit.afterUrl);
      setEdit(rec, { afterUrl: urlFor(reply.after), message: rec.photo.edit.message === 'msgEditFailed' || rec.photo.edit.message === 'msgEditTimedOut' ? null : rec.photo.edit.message });
    } else if (reply.type === 'missing') {
      // The worker let this photo's working copy go: develop it again, keeping the recipe and its Undo history.
      queueEdit(rec, true);
    }
  };

  /** Apply a new edit step (one Undo step, or merged into the last one while a control is being dragged). */
  const applyStep = (rec: Rec, step: EditStep, coalesce?: string) => {
    if (!rec.history) rec.history = new UndoHistory<EditStep>({ recipe: currentRecipe(rec) ?? originalLook(), strength: rec.strength, manual: currentManual(rec) });
    rec.touched.edit = true;
    rec.restoredRecipe = null;
    rec.restoredManual = undefined;
    rec.history.push(step, coalesce);
    showStep(rec, rec.history.present);
  };

  const showStep = (rec: Rec, step: EditStep) => {
    rec.strength = step.strength;
    setEdit(rec, { recipe: step.recipe, strength: step.strength });
    persist(rec);
    scheduleRender(rec);
  };

  const updateRecipe = (id: string, patch: Partial<PhotoEdit>) => {
    const rec = byId.get(id);
    if (!rec || !patch || typeof patch !== 'object') return;
    const base = currentRecipe(rec) ?? originalLook();
    applyStep(rec, { recipe: patchRecipe(base, patch), strength: rec.strength, manual: mergeManual(currentManual(rec), patch) }, patchKey(patch));
  };

  const setStrength = (id: string, strength: number) => {
    const rec = byId.get(id);
    const auto = rec?.photo.edit.auto;
    if (!rec || !auto || !Number.isFinite(strength)) return;
    const s = clamp(strength, 0, 1);
    // Strength scales only the automatic edit: the person's hand changes stay on top, exactly as they set them.
    applyStep(rec, { recipe: recipeWithStrength(auto.recipe, s, currentManual(rec)), strength: s }, 'strength');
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
    applyStep(rec, { recipe: { ...DEFAULT_EDIT }, strength: 0, manual: {} });
  };

  // ---------------------------------------------------------------- export

  const exportPhotos = async (request: V3ExportRequest, onProgress: (p: V3ExportProgress) => void, signal?: AbortSignal): Promise<V3ExportProgress> => {
    const ids = [...new Set(request.photoIds)];
    const progress: V3ExportProgress = { done: 0, total: ids.length, current: null, failed: [], files: [] };
    const report = () => { try { onProgress({ ...progress, failed: [...progress.failed], files: [...files] }); } catch { /* the caller's own error */ } };
    const used = new Set<string>();
    const formats = exportFormatsOf(request);
    const files: V3ExportedFile[] = [];
    const quality = Number.isFinite(request.quality) ? clamp(request.quality, 0.5, 1) : 0.92;
    const format = request.format === 'tiff16' ? 'tiff16' : 'jpeg';
    report();
    for (let index = 0; index < ids.length; index += 1) {
      const id = ids[index];
      if (signal?.aborted || disposed) {
        for (const rest of ids.slice(index)) progress.failed.push({ id: rest, message: 'msgExportCancelled' });
        break;
      }
      const rec = byId.get(id);
      progress.current = id;
      report();
      if (!rec) {
        progress.failed.push({ id, message: 'msgPhotoNotFound' });
      } else if (rec.photo.stage === 'unreadable' || rec.kind === 'unsupported') {
        progress.failed.push({ id, message: rec.photo.problem ?? 'problemCouldNotRead' });
      } else {
        try {
          const recipe = currentRecipe(rec) ?? { ...DEFAULT_EDIT };
          const reply = await runHeavy(async () => {
            if (signal?.aborted) throw new Error('msgExportCancelled');
            const opened = await openSource(rec, true);
            const hold = holdFor(rec.photo.edit.auto?.subject, rec.photo.exif.focusBox);
            return askEdit({ type: 'export', job: (nextJob += 1), source: opened.source, recipe, format, quality, formats, hold }, opened.transfer, EXPORT_TIMEOUT_MS * formats.length);
          });
          if (reply.type !== 'exported') throw new Error('msgExportFailed');
          for (const out of reply.files) {
            const name = formatFileName(rec.file.name, out.format, format, used, out.width, out.height);
            downloadBlob(out.file, name);
            files.push({ id, format: out.format, name, width: out.width, height: out.height, fit: out.fit });
            report();
            await pause(DOWNLOAD_GAP_MS);
          }
        } catch (error) {
          const key = keyOf(error, 'msgExportFailed');
          progress.failed.push({ id, message: key === 'msgEditTimedOut' ? 'msgExportTimedOut' : key === 'msgEditFailed' ? 'msgExportFailed' : key });
        }
      }
      progress.done += 1;
      report();
    }
    progress.current = null;
    report();
    return { ...progress, failed: [...progress.failed], files: [...files] };
  };

  // ---------------------------------------------------------------- clear and dispose

  const forgetAll = () => {
    for (const rec of recs) if (rec.renderTimer) clearTimeout(rec.renderTimer);
    for (const run of running.values()) clearTimeout(run.timer);
    running.clear();
    measureQueue.length = 0;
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
    if (editWorker) editWorker.postMessage({ type: 'forget' } satisfies EditJob);
    recs.length = 0;
    admitQueue.length = 0;
    admitHead = 0;
    if (admitTimer) { clearTimeout(admitTimer); admitTimer = null; }
    arrivingCount = 0;
    firstMeasuredMarked = false;
    byId.clear();
    keys.clear();
    lastPick = null;
    revokeAll();
    if (regroupTimer) { clearTimeout(regroupTimer); regroupTimer = null; }
  };

  const clear = () => {
    void store.flush();
    forgetAll();
    changed();
  };

  const dispose = () => {
    if (disposed) return;
    void store.flush();
    for (const slot of slots) slot.worker.terminate();
    slots.length = 0;
    forgetAll();
    disposed = true;
    failEditWorker('msgEditFailed');
    if (notifyTimer) clearTimeout(notifyTimer);
    if (notifyFrame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(notifyFrame);
    notifyScheduled = false;
    listeners.clear();
    store.close();
  };

  return {
    snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    addFiles,
    clear,
    setDecision,
    setRating,
    pick,
    setPicked,
    suggestedCount,
    editPicks,
    editNow,
    updateRecipe,
    setStrength,
    undo,
    redo,
    resetEdit,
    exportPhotos,
    dispose,
  };
}
