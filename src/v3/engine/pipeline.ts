/**
 * V3's background pipeline (pipeline.test.ts): runs ahead of the person and caches what Edit needs, so a photo opens
 * ready. Per photo, after the classical measure:
 *
 *   subject boxes (RF-DETR Nano, fused with the camera AF point)  ┐ on the ≤512 px preview, every photo
 *   subject labels (SigLIP 2)                                     ┘
 *   species (BioCLIP 2 on the subject crop)    best and picks whose labels (or detector) say a living subject; "unknown" below the bar, never a forced name
 *   mask (SAM 2.1, prompted by the fused box)  picks first, then the best
 *   half-size develop                          picks that are RAW, when the RAW provider offers it
 *   automatic edit                             picks, once the develop and mask are in
 *
 * Which model a stage uses, and whether it may, is decided by the licence gate (pipelineGate.ts) through the runners
 * (pipelineRunners.ts). A stage with no runner, a refused model, or a model that fails gives the classical answer
 * instead (AF box, no labels, "unknown" species, the box as the mask hint): V3 works fully with every model off.
 *
 * Scheduling across cores and memory is pipelineScheduler.ts. Small results are cached per photo (IndexedDB,
 * pipelineCache.ts) under the model that made them, so reopening a shoot does not run anything twice.
 */
import type { V3Readiness, V3StageState } from '../contract';
import { livingSubjectFrom } from '../../core/analyseWire';
import { fuseSubject, type BoxCandidate, type FusedSubject, type UnitBox } from '../../core/subjectFusion';
import { kindOfLabels, labelsTheSubjectAllows } from '../../core/subjectKinds';
import {
  DEVELOP_MB, PipelineScheduler, type PipelineStage, type PipelineTask, type PoolPlan, type Urgency,
} from './pipelineScheduler';

/**
 * - `pick`: the person's pick (everything, including the automatic edit);
 * - `likely`: pre-warm (src/core/prewarmPlan.ts): what "Edit N picks" would choose, before the person has chosen. Its
 *   half-size develop and analyses run at the lowest priority, so Edit opens on them; it is never edited automatically;
 * - `best`: the measured best of a burst (analyses); `rest`: the light stages only.
 */
export type PhotoRole = 'pick' | 'likely' | 'best' | 'rest';

/** A picture for the model stages: the photo's bounded preview (long edge ≤512 px), upright. */
export interface PipelinePicture {
  width: number;
  height: number;
  source: CanvasImageSource;
  /** The original's file name (model stubs in the browser specs answer by it; no runner reads it). */
  name?: string;
  /** The photo's id in the pipeline, set by the pipeline when it hands the picture to a runner (per-photo consent, counting). */
  photoId?: string;
  /** Let the picture go once every model stage has read it. */
  release?(): void;
  /**
   * A larger upright picture of the same photo, when one is cheap to get (the screen preview: the JPEG itself, or a RAW's
   * own mid preview; never a RAW develop), for reading a small subject's crop. Null when there is none.
   */
  larger?(): Promise<PipelinePicture | null>;
}

export interface PipelinePhoto {
  id: string;
  /** Stable per file (name + size + last-modified): the cache key. */
  key: string;
  isRaw: boolean;
  /** The camera's AF point as fractions of the upright frame, when the file says. A hint, never proof. */
  focusBox: UnitBox | null;
  role: PhotoRole;
  /** The bounded preview, or null when there is none yet (the photo is skipped until it is added again). */
  picture(): Promise<PipelinePicture | null>;
  /**
   * True when the pick came back from an earlier session already prepared (its Auto result and recipe kept): nothing is
   * developed or edited ahead for it; Edit develops it once, when it is opened. Absent means false.
   */
  prepared?(): boolean;
}

export interface Label { label: string; score: number }
export interface SpeciesAnswer { common: string; scientific: string; share: number }
/** A soft subject mask on a coarse grid (0..255 per cell), row by row, over the whole upright frame. */
export interface MaskAlpha {
  width: number;
  height: number;
  data: number[];
  /** The confidence the masking engine gave the outline (src/core/subjectMaskFusion.ts); the model alone is never high. */
  confidence?: 'high' | 'medium' | 'low';
}

export interface PipelineMask {
  /** The prompt box (the fused subject), or for a rough-box outline the extent of what SAM 2.1 drew. */
  box: UnitBox;
  /**
   * 'rough': no subject finder box (RF-DETR has no helicopter class and misses many gliders), so the outline was drawn
   * from the classical subject's rough box, for a photo the labels say is an aircraft. Never a made-up class.
   */
  prompt?: 'rough';
  /** 'model' when a mask model drew the outline; 'classical' when only the box is known (the edit worker refines it). */
  source: 'model' | 'classical';
  alpha: MaskAlpha | null;
}

/** Where a model stage's answer was made: on this device, or by the opt-in cloud service (src/providers/cloudAnalyse.ts). */
export type RanIn = 'device' | 'cloud';

/** A runner's answer that the cloud service made, so the pipeline can say (and cache) where it ran. */
export class RanInCloud<T> {
  constructor(readonly value: T) {}
}

export interface PipelineResults {
  labels: Label[] | null;
  subject: FusedSubject | null;
  /** 'unknown' when no model answered clearly (or none is allowed). Never a forced name. */
  species: SpeciesAnswer | 'unknown' | null;
  mask: PipelineMask | null;
  /** Where each model answer was made (only stages a model answered). */
  ranIn?: Partial<Record<'subject' | 'labels' | 'species' | 'mask', RanIn>>;
}

/** A runner's answer: the value (made on this device), the same wrapped in RanInCloud, or null (not usable: classical). */
export type Placed<T> = T | RanInCloud<T> | null;

/** A stage runner returns null when its model is not usable here (not installed, refused by the gate). */
export interface PipelineRunners {
  /** Ids of the models behind each runner, for the cache key and the memory estimate. */
  models: Partial<Record<'labels' | 'boxes' | 'species' | 'mask', { id: string; memoryMB: number }>>;
  /**
   * Whether a model is usable right now (allowed and installed), asked before any picture is read or work is queued.
   * Absent: assume yes and let the runner answer null.
   */
  usable?: Partial<Record<'labels' | 'boxes' | 'species' | 'mask', () => Promise<boolean>>>;
  /** What the photo shows; with the fused subject, so an unsure reading of a small subject can be read again on its crop. */
  labels?: (picture: PipelinePicture, signal: AbortSignal, hints?: { subject: FusedSubject | null }) => Promise<Placed<Label[]>>;
  boxes?: (picture: PipelinePicture, signal: AbortSignal) => Promise<Placed<BoxCandidate[]>>;
  species?: (picture: PipelinePicture, box: UnitBox, signal: AbortSignal, hints?: { labels: Label[] | null; subject: FusedSubject | null }) => Promise<Placed<SpeciesAnswer | 'unknown'>>;
  /** The outline for the fused subject (its box, and the whole fusion so an AF-point-only box is not taken for the subject's extent). */
  mask?: (picture: PipelinePicture, box: UnitBox | null, signal: AbortSignal, hints?: { subject: FusedSubject | null; focusBox: UnitBox | null }) => Promise<Placed<MaskAlpha>>;
  /** A half-size develop of a RAW (kept in memory for the edit; never cached on disk). */
  /**
   * How many photos of this model the processing service may take at once right now (0: none go to the cloud). Above 0,
   * the model's tasks run in the scheduler's cloud lane, as wide as this, instead of one at a time behind this device's
   * one session (pipelineScheduler.ts). Absent: every model task is a device task.
   */
  cloudLanes?: Partial<Record<'labels' | 'boxes' | 'species' | 'mask', () => Promise<number>>>;
  /** Every model stage of a photo has settled (its picture is let go next): e.g. counted once per photo in Jobs. */
  modelsDone?: (picture: PipelinePicture) => void;
  develop?: (photoId: string, signal: AbortSignal) => Promise<unknown | null>;
  /** The automatic edit, given what the pipeline found. True when it made a recipe. */
  edit?: (photoId: string, inputs: { results: PipelineResults; developed: unknown | null }, signal: AbortSignal) => Promise<boolean | null>;
}

export { SPECIES_MIN_LEAD, SPECIES_MIN_SHARE, speciesAnswerFrom } from '../../core/analyseWire';

/**
 * Does what was found say a living subject (so a species model is worth running)? The subject labels decide when they
 * name a kind we know; with no known label, the detector's own label for the fused subject decides. Neither: no (an AF
 * point alone says nothing about what is there), so the species model never runs on an aircraft, a landscape or an
 * unknown subject. The same rule the cloud service applies (src/core/analyseWire.ts).
 */
export function livingSubject(results: Pick<PipelineResults, 'labels' | 'subject'>): boolean {
  return livingSubjectFrom(results.labels, results.subject?.label ?? null);
}

/** Kinds the detector (COCO) often has no box for, outlined from a rough box instead: aircraft and helicopters. */
const ROUGH_OUTLINE_KINDS: ReadonlySet<string> = new Set(['aircraft', 'helicopter']);

/** With no finder box, should the outline still be drawn from the classical subject's rough box? Only for aircraft. */
export function roughOutlineWanted(results: Pick<PipelineResults, 'labels' | 'subject'>): boolean {
  if (results.subject?.box) return false;
  const kind = kindOfLabels(results.labels);
  return !!kind && ROUGH_OUTLINE_KINDS.has(kind);
}

/** The box round an outline's cells at or above half strength (fractions of the frame); null when it has none. */
export function maskExtent(alpha: Pick<MaskAlpha, 'width' | 'height' | 'data'>): UnitBox | null {
  const { width, height, data } = alpha;
  if (!(width > 0 && height > 0) || data.length !== width * height) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (data[y * width + x] < 128) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x: x0 / width, y: y0 / height, w: (x1 + 1 - x0) / width, h: (y1 + 1 - y0) / height };
}

export interface PipelineCache {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): void;
}

export const memoryCache = (): PipelineCache & { size(): number } => {
  const map = new Map<string, unknown>();
  return { get: async (key) => map.get(key), put: (key, value) => { map.set(key, value); }, size: () => map.size };
};

export interface PipelineOptions {
  plan: PoolPlan;
  runners: PipelineRunners;
  cache?: PipelineCache;
  /** Bound bridge/cache checks and preview reads before inference; tests may shorten these waits. */
  preflightTimeoutMs?: number;
  pictureTimeoutMs?: number;
  /**
   * The longest one model run may take once it has started (default RUN_TIMEOUT_MS). Past it the photo gets the classical
   * answer, and that model is not asked again in this session: a run that never answers would otherwise hold its photo on
   * "Finding subject", and every photo queued behind it on the same model, for ever.
   */
  runTimeoutMs?: number;
  /** A photo's readiness changed. */
  onChange?: (id: string) => void;
}

export const NOT_STARTED: V3Readiness = {
  subject: 'waiting', labels: 'waiting', species: 'waiting', mask: 'waiting', develop: 'waiting', edit: 'waiting', readyToEdit: false,
};

const PREFLIGHT_TIMEOUT_MS = 15_000;
const PICTURE_TIMEOUT_MS = 60_000;
/**
 * Longer than any run measured on a slow laptop, loading included (the largest, BioCLIP 2, loads in tens of seconds
 * natively), and longer than the WebAssembly worker's own load and run limits together (offThreadSession.ts: 120 s + 180 s).
 */
const RUN_TIMEOUT_MS = 330_000;

/** A model run that went past its limit (pipeline `runTimeoutMs`). */
class ModelRunTimedOut extends Error {
  constructor(readonly modelId: string, ms: number) { super(`The ${modelId} model did not answer within ${Math.round(ms / 1000)} s.`); this.name = 'ModelRunTimedOut'; }
}

/** A bridge or cache may never settle. Use the safe answer without losing a late-created bitmap. */
function settleWithin<T>(work: () => Promise<T>, ms: number, fallback: T, late?: (value: T) => void): Promise<T> {
  return new Promise<T>((resolve) => {
    let finished = false;
    const finish = (value: T) => {
      if (finished) { try { late?.(value); } catch { /* release must not reject */ } return; }
      finished = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(fallback), ms);
    void Promise.resolve().then(work).then(finish, () => { if (!finished) finish(fallback); });
  });
}

const LIGHT_MB = 64;
const EDIT_MB = 300;
const STAGES = ['subject', 'labels', 'species', 'mask', 'develop', 'edit'] as const;
type Stage = typeof STAGES[number];
const SCHEDULER_STAGE: Readonly<Record<Stage, PipelineStage>> = {
  subject: 'boxes', labels: 'labels', species: 'species', mask: 'mask', develop: 'develop', edit: 'edit',
};

const isAbort = (error: unknown) => (error as { name?: string } | null)?.name === 'AbortError';
const settled = (state: V3StageState) => state !== 'waiting' && state !== 'running';

interface Entry {
  photo: PipelinePhoto;
  state: Record<Stage, V3StageState>;
  results: PipelineResults;
  developed: unknown | null;
  picture: Promise<PipelinePicture | null> | null;
  /** Bumped on remove and re-add: an answer for an older generation is ignored. */
  generation: number;
  started: Set<Stage>;
}

interface WorkTask extends PipelineTask { work(signal: AbortSignal): Promise<unknown> }

export interface PhotoPipeline {
  /** Add a photo (after it is measured) or update it (its role changed): missing stages are scheduled. */
  add(photo: PipelinePhoto): void;
  setRole(id: string, role: PhotoRole): void;
  /** The photo on screen jumps the queue (null: none). */
  focus(id: string | null): void;
  /** Photos being exported come next. */
  exporting(ids: readonly string[]): void;
  /** Hold new work while a slider is dragged. */
  pause(paused: boolean): void;
  remove(id: string): void;
  clear(): void;
  dispose(): void;
  readiness(id: string): V3Readiness;
  results(id: string): PipelineResults | null;
  /** The half-size develop for the edit, handed over once (the pipeline lets it go). */
  takeDevelop(id: string): unknown | null;
  readonly scheduler: PipelineScheduler<unknown>;
}

export function createPhotoPipeline(options: PipelineOptions): PhotoPipeline {
  const { runners } = options;
  const cache = options.cache ?? memoryCache();
  const preflightMs = options.preflightTimeoutMs ?? PREFLIGHT_TIMEOUT_MS;
  const pictureMs = options.pictureTimeoutMs ?? PICTURE_TIMEOUT_MS;
  const runMs = options.runTimeoutMs ?? RUN_TIMEOUT_MS;
  /** Models that went silent past their limit in this session: the classical answer from then on (never a long wait again). */
  const silent = new Set<string>();
  const scheduler = new PipelineScheduler<unknown>(options.plan, (task, signal) => (task as WorkTask).work(signal));
  const entries = new Map<string, Entry>();
  let focused: string | null = null;
  let exportIds = new Set<string>();
  let generation = 0;

  const urgencyFor = (entry: Entry): Urgency => {
    const id = entry.photo.id;
    if (id === focused) return 'screen';
    if (exportIds.has(id)) return 'export';
    // Pre-warm waits behind everything the person asked for: the lowest urgency.
    return entry.photo.role === 'pick' ? 'pick' : entry.photo.role === 'best' ? 'best' : 'rest';
  };
  const reprioritise = (entry: Entry) => scheduler.setUrgency(entry.photo.id, urgencyFor(entry));

  const notify = (entry: Entry) => { if (entries.get(entry.photo.id) === entry) options.onChange?.(entry.photo.id); };
  const set = (entry: Entry, stage: Stage, state: V3StageState) => {
    if (entry.state[stage] === state) return;
    entry.state[stage] = state;
    notify(entry);
  };

  const cacheKey = (entry: Entry, stage: Stage, model: string) => `${entry.photo.key}|${stage}|${model}`;

  const pictureOf = (entry: Entry) => {
    entry.picture ??= settleWithin(() => entry.photo.picture(), pictureMs, null, (picture) => picture?.release?.());
    return entry.picture;
  };
  const maybeReleasePicture = (entry: Entry) => {
    const modelStages: Stage[] = ['subject', 'labels', 'species', 'mask'];
    if (!entry.picture || !modelStages.every((s) => settled(entry.state[s]))) return;
    const held = entry.picture;
    entry.picture = null;
    void held.then((picture) => { if (picture) { try { runners.modelsDone?.(picture); } catch { /* the runner's own error */ } } picture?.release?.(); });
  };

  const enqueue = (entry: Entry, stage: Stage, memoryMB: number, modelKey: string | null, work: (signal: AbortSignal) => Promise<unknown>, modelMB?: number, lane: 'device' | 'cloud' = 'device') => {
    const task: WorkTask = {
      photo: entry.photo.id, stage: SCHEDULER_STAGE[stage], resource: stage === 'develop' ? 'develop' : 'light', memoryMB, modelKey, work,
      ...(modelMB ? { modelMB } : {}), ...(lane === 'cloud' ? { lane } : {}),
    };
    return scheduler.enqueue(task);
  };

  /** Run one model stage: cached answer, else the model through the scheduler, else (no model, refusal, failure) classical. */
  async function modelStage<T>(entry: Entry, stage: Stage, runnerKey: 'labels' | 'boxes' | 'species' | 'mask',
    run: ((picture: PipelinePicture, signal: AbortSignal) => Promise<Placed<T>>) | null, classical: () => T, apply: (value: T, fromModel: boolean) => void): Promise<void> {
    const gen = entry.generation;
    const model = runners.models[runnerKey];
    const done = (value: T, fromModel: boolean, where: RanIn = 'device') => {
      if (entry.generation !== gen) return;
      const ranIn = { ...entry.results.ranIn };
      if (fromModel) ranIn[stage as keyof typeof ranIn] = where; else delete ranIn[stage as keyof typeof ranIn];
      entry.results.ranIn = ranIn;
      apply(value, fromModel);
      set(entry, stage, fromModel ? 'done' : 'classical');
    };
    if (!run || !model || silent.has(model.id)) { done(classical(), false); return; }
    // Usable first (licence gate, owner kill switch, the person's "Use" switch, installed), and only then the cache: a
    // cached answer is never shown for a model the person or the owner has switched off since it was made.
    const usable = runners.usable?.[runnerKey];
    if (usable && !(await settleWithin(usable, preflightMs, false))) { if (entry.generation === gen) done(classical(), false); return; }
    if (entry.generation !== gen) return;
    const key = cacheKey(entry, stage, model.id);
    const cached = await settleWithin<unknown>(() => cache.get(key), preflightMs, undefined);
    if (entry.generation !== gen) return;
    if (cached !== undefined && cached !== null) {
      // Same model, same answer wherever it ran; the place is kept beside it (absent: this device).
      const where = await settleWithin<unknown>(() => cache.get(`${key}|ranIn`), preflightMs, undefined);
      if (entry.generation !== gen) return;
      done(cached as T, true, where === 'cloud' ? 'cloud' : 'device');
      return;
    }
    // Routed to the cloud: its own lane, as wide as the service takes, holding none of this device's model session.
    const lanes = await settleWithin(() => runners.cloudLanes?.[runnerKey]?.() ?? Promise.resolve(0), preflightMs, 0);
    if (entry.generation !== gen) return;
    const viaCloud = lanes > 0;
    if (viaCloud) scheduler.setCloudSlots(lanes);
    set(entry, stage, 'running');
    try {
      // The model's session is counted while it stays loaded (modelMB); the task itself holds only a light working set.
      const answer = await enqueue(entry, stage, LIGHT_MB, viaCloud ? null : model.id, async (signal) => {
        const picture = await pictureOf(entry);
        if (!picture) return null;
        signal.throwIfAborted?.();
        // The runner learns which photo this is (the cloud's per-batch consent names photos); the picture itself is shared.
        picture.photoId ??= entry.photo.id;
        // Asked again here: a photo queued behind a run that went silent is not sent to the same model.
        if (silent.has(model.id)) return null;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ModelRunTimedOut(model.id, runMs)), runMs); });
        try {
          return await Promise.race([run(picture, signal), limit]);
        } catch (error) {
          // A slow cloud run falls back to this device inside its runner; only a run on this device marks the model silent.
          if (error instanceof ModelRunTimedOut && !viaCloud) silent.add(model.id);
          throw error;
        } finally {
          clearTimeout(timer);
        }
      }, viaCloud ? undefined : model.memoryMB, viaCloud ? 'cloud' : 'device') as Placed<T> | undefined;
      const where: RanIn = answer instanceof RanInCloud ? 'cloud' : 'device';
      const value = answer instanceof RanInCloud ? answer.value as T | null : answer;
      if (value === null || value === undefined) { done(classical(), false); return; }
      cache.put(key, value);
      if (where === 'cloud') cache.put(`${key}|ranIn`, 'cloud');
      done(value, true, where);
    } catch (error) {
      if (entry.generation !== gen) return;
      if (isAbort(error)) { set(entry, stage, 'waiting'); entry.started.delete(stage); return; }
      console.warn(`InFlight pipeline: ${stage} fell back to the classical path`, error);
      done(classical(), false);
    }
  }

  const needs = (entry: Entry, stage: Stage): boolean => {
    const role = entry.photo.role;
    switch (stage) {
      case 'subject': case 'labels': return true;
      case 'species': case 'mask': return role === 'pick' || role === 'likely' || role === 'best';
      case 'develop': return (role === 'pick' || role === 'likely') && entry.photo.isRaw && !!runners.develop && !entry.photo.prepared?.();
      case 'edit': return role === 'pick' && !!runners.edit && !entry.photo.prepared?.();
    }
  };

  const ready = (entry: Entry, stage: Stage): boolean => {
    switch (stage) {
      case 'subject': case 'develop': return true;
      // The labels read the subject's crop when the whole frame is unsure and the subject is small, so they follow it.
      case 'labels': return settled(entry.state.subject);
      // Species also waits for the labels: it runs only on a living subject (livingSubject), never on an aircraft.
      case 'species': return settled(entry.state.subject) && settled(entry.state.labels);
      // The labels too: with no finder box they say whether an aircraft is there to outline from a rough box.
      case 'mask': return settled(entry.state.subject) && settled(entry.state.labels);
      case 'edit': return settled(entry.state.mask) && settled(entry.state.develop);
    }
  };

  const start = (entry: Entry, stage: Stage): Promise<void> => {
    const gen = entry.generation;
    switch (stage) {
      case 'subject':
        return modelStage<BoxCandidate[]>(entry, 'subject', 'boxes', runners.boxes ?? null, () => [],
          (candidates) => { entry.results.subject = fuseSubject(candidates, entry.photo.focusBox); });
      case 'labels':
      {
        const hints = { subject: entry.results.subject };
        const run = runners.labels ? (picture: PipelinePicture, signal: AbortSignal) => runners.labels!(picture, signal, hints) : null;
        // A whole-frame label the subject finder contradicts (the river behind a boxed bird, a car nobody boxed) is unknown.
        return modelStage<Label[]>(entry, 'labels', 'labels', run, () => [], (labels) => {
          entry.results.labels = labelsTheSubjectAllows(labels, entry.results.subject, entry.state.subject === 'done');
        });
      }
      case 'species': {
        const box = entry.results.subject?.box ?? null;
        if (!box) { entry.results.species = 'unknown'; set(entry, 'species', 'classical'); return Promise.resolve(); }
        if (runners.species && runners.models.species && !livingSubject(entry.results)) { entry.results.species = null; set(entry, 'species', 'skipped'); return Promise.resolve(); }
        const speciesHints = { labels: entry.results.labels, subject: entry.results.subject };
        const run = runners.species ? (picture: PipelinePicture, signal: AbortSignal) => runners.species!(picture, box, signal, speciesHints) : null;
        return modelStage<SpeciesAnswer | 'unknown'>(entry, 'species', 'species', run, () => 'unknown', (answer) => { entry.results.species = answer; });
      }
      case 'mask': {
        const box = entry.results.subject?.box ?? null;
        const hints = { subject: entry.results.subject, focusBox: entry.photo.focusBox };
        if (!box) {
          // No finder box and no AF point: an aircraft the detector has no class for (a helicopter, a glider) is still
          // outlined, from the classical subject's rough box; anything else keeps the classical answer.
          if (!roughOutlineWanted(entry.results)) { entry.results.mask = null; set(entry, 'mask', 'classical'); return Promise.resolve(); }
          const rough = runners.mask ? (picture: PipelinePicture, signal: AbortSignal) => runners.mask!(picture, null, signal, hints) : null;
          return modelStage<MaskAlpha | null>(entry, 'mask', 'mask', rough, () => null, (alpha, fromModel) => {
            const drawn = fromModel && alpha ? maskExtent(alpha) : null;
            entry.results.mask = drawn ? { box: drawn, source: 'model', alpha, prompt: 'rough' } : null;
          });
        }
        const run = runners.mask ? (picture: PipelinePicture, signal: AbortSignal) => runners.mask!(picture, box, signal, hints) : null;
        return modelStage<MaskAlpha | null>(entry, 'mask', 'mask', run, () => null, (alpha, fromModel) => {
          entry.results.mask = { box, source: fromModel && alpha ? 'model' : 'classical', alpha: fromModel ? alpha : null };
        });
      }
      case 'develop': {
        set(entry, 'develop', 'running');
        return enqueue(entry, 'develop', DEVELOP_MB, null, (signal) => runners.develop!(entry.photo.id, signal)).then((developed) => {
          if (entry.generation !== gen) return;
          // A pre-warm that is no longer wanted by the time it lands is let go at once.
          const wanted = entry.photo.role === 'pick' || entry.photo.role === 'likely';
          entry.developed = wanted ? developed ?? null : null;
          if (!wanted) { set(entry, 'develop', 'waiting'); entry.started.delete('develop'); return; }
          set(entry, 'develop', developed ? 'done' : 'skipped');
        }, (error) => {
          if (entry.generation !== gen) return;
          if (isAbort(error)) { set(entry, 'develop', 'waiting'); entry.started.delete('develop'); return; }
          console.warn('InFlight pipeline: the half-size develop failed; the edit develops as before', error);
          set(entry, 'develop', 'failed');
        });
      }
      case 'edit': {
        set(entry, 'edit', 'running');
        return enqueue(entry, 'edit', EDIT_MB, 'edit', (signal) => runners.edit!(entry.photo.id, { results: entry.results, developed: entry.developed }, signal)).then((made) => {
          if (entry.generation !== gen) return;
          set(entry, 'edit', made ? 'done' : made === false ? 'classical' : 'skipped');
        }, (error) => {
          if (entry.generation !== gen) return;
          if (isAbort(error)) { set(entry, 'edit', 'waiting'); entry.started.delete('edit'); return; }
          console.warn('InFlight pipeline: the automatic edit failed here; Edit will run it when opened', error);
          set(entry, 'edit', 'failed');
        });
      }
    }
  };

  /** Start every stage whose inputs are in and that is not started yet. Idempotent; called after each change. */
  const drive = (entry: Entry) => {
    if (entries.get(entry.photo.id) !== entry) return;
    for (const stage of STAGES) {
      if (entry.started.has(stage)) continue;
      if (!needs(entry, stage)) { set(entry, stage, 'skipped'); continue; }
      if (entry.state[stage] === 'skipped') set(entry, stage, 'waiting'); // the role changed: it is needed now
      if (!ready(entry, stage)) continue;
      entry.started.add(stage);
      void start(entry, stage).then(() => { maybeReleasePicture(entry); drive(entry); });
    }
    maybeReleasePicture(entry);
  };

  const fresh = (photo: PipelinePhoto): Entry => ({
    photo,
    state: { subject: 'waiting', labels: 'waiting', species: 'waiting', mask: 'waiting', develop: 'waiting', edit: 'waiting' },
    results: { labels: null, subject: null, species: null, mask: null },
    developed: null,
    picture: null,
    generation: (generation += 1),
    started: new Set(),
  });

  const readinessOf = (entry: Entry | undefined): V3Readiness => {
    if (!entry) return NOT_STARTED;
    const s = entry.state;
    const readyToEdit = (['subject', 'mask', 'develop', 'edit'] as const).every((stage) => settled(s[stage]));
    return { subject: s.subject, labels: s.labels, species: s.species, mask: s.mask, develop: s.develop, edit: s.edit, readyToEdit };
  };

  const clear = () => {
    for (const entry of entries.values()) { entry.generation = -1; void entry.picture?.then((picture) => picture?.release?.()); }
    entries.clear();
    scheduler.cancelAll();
  };

  return {
    scheduler,
    add(photo) {
      const existing = entries.get(photo.id);
      if (existing && existing.photo.key === photo.key) {
        existing.photo = { ...photo, picture: existing.photo.picture };
        reprioritise(existing);
        drive(existing);
        notify(existing);
        return;
      }
      if (existing) {
        existing.generation = -1;
        const held = existing.picture;
        existing.picture = null;
        void held?.then((picture) => picture?.release?.()).catch(() => undefined);
        scheduler.cancel(photo.id);
      }
      const entry = fresh(photo);
      entries.set(photo.id, entry);
      reprioritise(entry);
      drive(entry);
      notify(entry);
    },
    setRole(id, role) {
      const entry = entries.get(id);
      if (!entry || entry.photo.role === role) return;
      const was = entry.photo.role;
      entry.photo = { ...entry.photo, role };
      // No longer a pick or likely (set aside, or no longer suggested): a develop made for it is let go (its memory is for
      // the photos still wanted), one waiting or running is stopped, and none is started; a pick's edit likewise.
      const wanted = (r: PhotoRole) => r === 'pick' || r === 'likely';
      if (wanted(was) && !wanted(role)) {
        scheduler.cancel(id, was === 'pick' ? ['develop', 'edit'] : ['develop']);
        if (entry.developed) { entry.developed = null; set(entry, 'develop', 'waiting'); entry.started.delete('develop'); }
      }
      reprioritise(entry);
      drive(entry);
      notify(entry);
    },
    focus(id) {
      const was = focused;
      focused = id;
      for (const changed of [was, id]) { const entry = changed ? entries.get(changed) : undefined; if (entry) reprioritise(entry); }
    },
    exporting(ids) {
      const was = exportIds;
      exportIds = new Set(ids);
      for (const id of new Set([...was, ...ids])) { const entry = entries.get(id); if (entry) reprioritise(entry); }
    },
    pause(paused) { scheduler.pause(paused); },
    remove(id) {
      const entry = entries.get(id);
      if (!entry) return;
      entry.generation = -1;
      entries.delete(id);
      scheduler.cancel(id);
      void entry.picture?.then((picture) => picture?.release?.());
    },
    clear,
    dispose() {
      clear();
      scheduler.cancelAll(true);
    },
    readiness: (id) => readinessOf(entries.get(id)),
    results: (id) => entries.get(id)?.results ?? null,
    takeDevelop(id) {
      const entry = entries.get(id);
      if (!entry) return null;
      const developed = entry.developed;
      entry.developed = null;
      return developed;
    },
  };
}

