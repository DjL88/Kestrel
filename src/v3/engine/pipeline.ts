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
import type { Suggestion } from '../../core/speciesMatch';
import { isLivingKind, kindOfLabels } from '../../core/subjectKinds';
import { fuseSubject, type BoxCandidate, type FusedSubject, type UnitBox } from '../../core/subjectFusion';
import {
  DEVELOP_MB, PipelineScheduler, type PipelineStage, type PipelineTask, type PoolPlan, type Urgency,
} from './pipelineScheduler';

export type PhotoRole = 'pick' | 'best' | 'rest';

/** A picture for the model stages: the photo's bounded preview (long edge ≤512 px), upright. */
export interface PipelinePicture {
  width: number;
  height: number;
  source: CanvasImageSource;
  /** The original's file name (model stubs in the browser specs answer by it; no runner reads it). */
  name?: string;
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
  /** The prompt box (the fused subject). */
  box: UnitBox;
  /** 'model' when a mask model drew the outline; 'classical' when only the box is known (the edit worker refines it). */
  source: 'model' | 'classical';
  alpha: MaskAlpha | null;
}

export interface PipelineResults {
  labels: Label[] | null;
  subject: FusedSubject | null;
  /** 'unknown' when no model answered clearly (or none is allowed). Never a forced name. */
  species: SpeciesAnswer | 'unknown' | null;
  mask: PipelineMask | null;
}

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
  labels?: (picture: PipelinePicture, signal: AbortSignal, hints?: { subject: FusedSubject | null }) => Promise<Label[] | null>;
  boxes?: (picture: PipelinePicture, signal: AbortSignal) => Promise<BoxCandidate[] | null>;
  species?: (picture: PipelinePicture, box: UnitBox, signal: AbortSignal) => Promise<SpeciesAnswer | 'unknown' | null>;
  /** The outline for the fused subject (its box, and the whole fusion so an AF-point-only box is not taken for the subject's extent). */
  mask?: (picture: PipelinePicture, box: UnitBox, signal: AbortSignal, hints?: { subject: FusedSubject | null; focusBox: UnitBox | null }) => Promise<MaskAlpha | null>;
  /** A half-size develop of a RAW (kept in memory for the edit; never cached on disk). */
  develop?: (photoId: string, signal: AbortSignal) => Promise<unknown | null>;
  /** The automatic edit, given what the pipeline found. True when it made a recipe. */
  edit?: (photoId: string, inputs: { results: PipelineResults; developed: unknown | null }, signal: AbortSignal) => Promise<boolean | null>;
}

/** A species is named only when the model's top share clears this bar and leads the runner-up clearly. */
export const SPECIES_MIN_SHARE = 0.6;
export const SPECIES_MIN_LEAD = 2;

/**
 * A ranking (relative shares among the configured names, not calibrated probabilities) to an answer: the top name only
 * when it clearly stands out, else 'unknown'. Never a forced name.
 */
export function speciesAnswerFrom(ranked: readonly Pick<Suggestion, 'label' | 'probability'>[]): SpeciesAnswer | 'unknown' {
  const [top, next] = ranked;
  if (!top || !(top.probability >= SPECIES_MIN_SHARE)) return 'unknown';
  if (next && top.probability < next.probability * SPECIES_MIN_LEAD) return 'unknown';
  const common = top.label.common?.trim();
  const scientific = top.label.scientific?.trim();
  return common && scientific ? { common, scientific, share: top.probability } : 'unknown';
}

/** Detector (RF-DETR, COCO) labels that are animals: a species name can belong to these. */
const LIVING_DETECTOR_LABELS: ReadonlySet<string> = new Set(['bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe']);

/**
 * Does what was found say a living subject (so a species model is worth running)? The subject labels decide when they
 * name a kind we know; with no known label, the detector's own label for the fused subject decides. Neither: no (an AF
 * point alone says nothing about what is there), so the species model never runs on an aircraft, a landscape or an
 * unknown subject.
 */
export function livingSubject(results: Pick<PipelineResults, 'labels' | 'subject'>): boolean {
  const kind = kindOfLabels(results.labels);
  if (kind) return isLivingKind(kind);
  const label = results.subject?.label?.toLowerCase() ?? null;
  return !!label && LIVING_DETECTOR_LABELS.has(label);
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
  /** A photo's readiness changed. */
  onChange?: (id: string) => void;
}

export const NOT_STARTED: V3Readiness = {
  subject: 'waiting', labels: 'waiting', species: 'waiting', mask: 'waiting', develop: 'waiting', edit: 'waiting', readyToEdit: false,
};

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
  const scheduler = new PipelineScheduler<unknown>(options.plan, (task, signal) => (task as WorkTask).work(signal));
  const entries = new Map<string, Entry>();
  let focused: string | null = null;
  let exportIds = new Set<string>();
  let generation = 0;

  const urgencyFor = (entry: Entry): Urgency => {
    const id = entry.photo.id;
    if (id === focused) return 'screen';
    if (exportIds.has(id)) return 'export';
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
    entry.picture ??= entry.photo.picture().catch(() => null);
    return entry.picture;
  };
  const maybeReleasePicture = (entry: Entry) => {
    const modelStages: Stage[] = ['subject', 'labels', 'species', 'mask'];
    if (!entry.picture || !modelStages.every((s) => settled(entry.state[s]))) return;
    const held = entry.picture;
    entry.picture = null;
    void held.then((picture) => picture?.release?.());
  };

  const enqueue = (entry: Entry, stage: Stage, memoryMB: number, modelKey: string | null, work: (signal: AbortSignal) => Promise<unknown>, modelMB?: number) => {
    const task: WorkTask = {
      photo: entry.photo.id, stage: SCHEDULER_STAGE[stage], resource: stage === 'develop' ? 'develop' : 'light', memoryMB, modelKey, work,
      ...(modelMB ? { modelMB } : {}),
    };
    return scheduler.enqueue(task);
  };

  /** Run one model stage: cached answer, else the model through the scheduler, else (no model, refusal, failure) classical. */
  async function modelStage<T>(entry: Entry, stage: Stage, runnerKey: 'labels' | 'boxes' | 'species' | 'mask',
    run: ((picture: PipelinePicture, signal: AbortSignal) => Promise<T | null>) | null, classical: () => T, apply: (value: T, fromModel: boolean) => void): Promise<void> {
    const gen = entry.generation;
    const model = runners.models[runnerKey];
    const done = (value: T, fromModel: boolean) => {
      if (entry.generation !== gen) return;
      apply(value, fromModel);
      set(entry, stage, fromModel ? 'done' : 'classical');
    };
    if (!run || !model) { done(classical(), false); return; }
    // Usable first (licence gate, owner kill switch, the person's "Use" switch, installed), and only then the cache: a
    // cached answer is never shown for a model the person or the owner has switched off since it was made.
    const usable = runners.usable?.[runnerKey];
    if (usable && !(await usable().catch(() => false))) { if (entry.generation === gen) done(classical(), false); return; }
    if (entry.generation !== gen) return;
    const key = cacheKey(entry, stage, model.id);
    const cached = await cache.get(key).catch(() => undefined);
    if (entry.generation !== gen) return;
    if (cached !== undefined && cached !== null) { done(cached as T, true); return; }
    set(entry, stage, 'running');
    try {
      // The model's session is counted while it stays loaded (modelMB); the task itself holds only a light working set.
      const value = await enqueue(entry, stage, LIGHT_MB, model.id, async (signal) => {
        const picture = await pictureOf(entry);
        if (!picture) return null;
        signal.throwIfAborted?.();
        return run(picture, signal);
      }, model.memoryMB) as T | null;
      if (value === null || value === undefined) { done(classical(), false); return; }
      cache.put(key, value);
      done(value, true);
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
      case 'species': case 'mask': return role === 'pick' || role === 'best';
      case 'develop': return role === 'pick' && entry.photo.isRaw && !!runners.develop;
      case 'edit': return role === 'pick' && !!runners.edit;
    }
  };

  const ready = (entry: Entry, stage: Stage): boolean => {
    switch (stage) {
      case 'subject': case 'develop': return true;
      // The labels read the subject's crop when the whole frame is unsure and the subject is small, so they follow it.
      case 'labels': return settled(entry.state.subject);
      // Species also waits for the labels: it runs only on a living subject (livingSubject), never on an aircraft.
      case 'species': return settled(entry.state.subject) && settled(entry.state.labels);
      case 'mask': return settled(entry.state.subject);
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
        return modelStage<Label[]>(entry, 'labels', 'labels', run, () => [], (labels) => { entry.results.labels = labels; });
      }
      case 'species': {
        const box = entry.results.subject?.box ?? null;
        if (!box) { entry.results.species = 'unknown'; set(entry, 'species', 'classical'); return Promise.resolve(); }
        if (runners.species && runners.models.species && !livingSubject(entry.results)) { entry.results.species = null; set(entry, 'species', 'skipped'); return Promise.resolve(); }
        const run = runners.species ? (picture: PipelinePicture, signal: AbortSignal) => runners.species!(picture, box, signal) : null;
        return modelStage<SpeciesAnswer | 'unknown'>(entry, 'species', 'species', run, () => 'unknown', (answer) => { entry.results.species = answer; });
      }
      case 'mask': {
        const box = entry.results.subject?.box ?? null;
        if (!box) { entry.results.mask = null; set(entry, 'mask', 'classical'); return Promise.resolve(); }
        const hints = { subject: entry.results.subject, focusBox: entry.photo.focusBox };
        const run = runners.mask ? (picture: PipelinePicture, signal: AbortSignal) => runners.mask!(picture, box, signal, hints) : null;
        return modelStage<MaskAlpha | null>(entry, 'mask', 'mask', run, () => null, (alpha, fromModel) => {
          entry.results.mask = { box, source: fromModel && alpha ? 'model' : 'classical', alpha: fromModel ? alpha : null };
        });
      }
      case 'develop': {
        set(entry, 'develop', 'running');
        return enqueue(entry, 'develop', DEVELOP_MB, null, (signal) => runners.develop!(entry.photo.id, signal)).then((developed) => {
          if (entry.generation !== gen) return;
          entry.developed = developed ?? null;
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
      if (existing) scheduler.cancel(photo.id);
      const entry = fresh(photo);
      entries.set(photo.id, entry);
      reprioritise(entry);
      drive(entry);
      notify(entry);
    },
    setRole(id, role) {
      const entry = entries.get(id);
      if (!entry || entry.photo.role === role) return;
      entry.photo = { ...entry.photo, role };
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

