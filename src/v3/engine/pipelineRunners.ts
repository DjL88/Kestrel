/**
 * The ONE place V3's pipeline reaches a learned model (noModels.test.ts enforces it). Every model is loaded lazily, by a
 * dynamic import of V2's own provider (RF-DETR, BioCLIP 2) or of a runner in the pack door (src/providers/v3Models/:
 * SigLIP 2, SAM 2.1, which also ask the door's own gate), and only after the licence gate (pipelineGate.ts) says yes, at each call, so an owner
 * switch takes effect at once. Providers keep one session per model (in its own worker where the provider has one), so
 * a model is loaded once and reused for every photo. Weights come only through the providers' opt-in, SHA-256-pinned
 * packs (src/core/optionalModels.ts); nothing here fetches a file.
 *
 * A runner returns null when its model is not usable here (refused, not installed, not offered on this device); the
 * pipeline then uses the classical answer.
 *
 * Opt-in cloud analysis (src/providers/cloudAnalyse.ts, off by default): with `cloud` given, each stage first asks the
 * same gate (licence, owner switch, the person's own Models switch), then the one hybrid router (routeStage 'analyse',
 * runHybrid: cloud on, Subject models switched on, connected, the service lists the model, estimated faster); only then
 * is the small preview sent. Any cloud error runs that photo on this device. Cloud answers come back wrapped in RanInCloud, so the pipeline says (and caches) where each one was made.
 */
import type { BoxCandidate, UnitBox } from '../../core/subjectFusion';
import { squareAround } from '../../core/subjectFusion';
import * as rawProvider from '../../providers/rawWasm';
import { gateModel, PIPELINE_MODELS, type GateAnswer, type ModelStage, type PipelineModel } from './pipelineGate';
import { RanInCloud, speciesAnswerFrom, type Label, type MaskAlpha, type Placed, type PipelinePicture, type PipelineRunners, type SpeciesAnswer } from './pipeline';
import { v3Pack, type V3ModelRole } from '../../core/v3ModelPacks';
import type { AnalyseAnswer, AnalyseTask } from '../../core/analyseWire';
import type { CloudAnalyser } from '../../providers/cloudAnalyse';

type Drawable = HTMLCanvasElement | ImageBitmap | HTMLImageElement;

/** What the pack door's labels runner (SigLIP 2) and outline runner (SAM 2.1) export (src/providers/v3Models/). */
export interface LabelsProvider {
  labelsUsable(): Promise<boolean>;
  labelPicture(picture: Drawable & { width: number; height: number }, signal?: AbortSignal, options?: { subjectBox?: UnitBox | null }): Promise<Label[] | null>;
}
export interface MaskProvider {
  outlineUsable(): Promise<boolean>;
  outlineFromBox(picture: Drawable & { width: number; height: number }, box: UnitBox | null, options?: { afBox?: UnitBox | null; score?: number; signal?: AbortSignal }): Promise<MaskAlpha | null>;
}

/**
 * Loaders for the stages served by the licence-gated pack door (src/providers/v3Models/): each runner there asks the
 * door's gate (licence, owner switch, the person's choice, device, consent) before it reads a file. Tests replace them.
 */
export const PACK_PROVIDERS: { labels: (() => Promise<LabelsProvider>) | null; mask: (() => Promise<MaskProvider>) | null } = {
  labels: () => import('../../providers/v3Models/siglip2Labels') as Promise<LabelsProvider>,
  mask: () => import('../../providers/v3Models/sam21Outline') as Promise<MaskProvider>,
};

/** The RAW provider's half-size develop, by the names it may be exported under (feature-detected, never assumed). */
export const HALF_DEVELOP_NAMES = ['developRawHalfInBrowser', 'developRaw16HalfInBrowser', 'developHalfRawInBrowser'] as const;
export type HalfDevelop = (file: Blob, options?: { signal?: AbortSignal }) => Promise<unknown>;

export function findHalfDevelop(module: Record<string, unknown>): HalfDevelop | null {
  for (const name of HALF_DEVELOP_NAMES) if (typeof module[name] === 'function') return module[name] as HalfDevelop;
  return null;
}

export interface RunnerOptions {
  /** The original file of a photo (only read); a linked original on the desktop app is read when asked for. */
  fileOf(id: string): Blob | null | Promise<Blob | null>;
  /** The automatic edit, when the engine hands it to the pipeline. */
  edit?: PipelineRunners['edit'];
  /** For tests: the half-size develop (null: none). Default: feature-detected on the RAW provider. */
  halfDevelop?: HalfDevelop | null;
  /** For tests: the gate. */
  gate?: (id: string) => GateAnswer;
  /** Opt-in cloud analysis (src/providers/cloudAnalyse.ts); absent: every stage runs on this device. */
  cloud?: CloudAnalyser | null;
  /** For tests: the person's own on/off per role (default: Settings › Models, src/providers/v3Models/gate.ts). */
  personOn?: (role: V3ModelRole) => Promise<boolean>;
}

const drawable = (picture: PipelinePicture) => picture.source as Drawable;
/** The preview as the door runners take it (its own width and height are the upright preview size). */
const sized = (picture: PipelinePicture) => picture.source as Drawable & { width: number; height: number };

/** How long a "is this pack installed?" answer is reused, so a shoot of thousands asks once, not per photo. */
const USABLE_TTL_MS = 5000;
function memo(ask: () => Promise<boolean>): () => Promise<boolean> {
  let last: { at: number; answer: Promise<boolean> } | null = null;
  return () => {
    const at = Date.now();
    if (!last || at - last.at > USABLE_TTL_MS) last = { at, answer: ask().catch(() => false) };
    return last.answer;
  };
}

/** The person's own switch in Settings › Models (kept by the pack door); a door that will not load counts as on. */
async function personOn(role: 'subjectBoxes' | 'speciesBestPicks'): Promise<boolean> {
  try { return (await import('../../providers/v3Models/gate')).v3PackChoices()[role] !== false; } catch { return true; }
}

/** For the cloud: the person's own switch, or the pack's default when they never chose (a door that will not load: off). */
async function personOnOrDefault(role: V3ModelRole): Promise<boolean> {
  try { return (await import('../../providers/v3Models/gate')).v3PackChoices()[role] ?? v3Pack(role).defaultOn; } catch { return false; }
}

const STAGE_ROLE: Readonly<Record<AnalyseTask, V3ModelRole>> = { labels: 'subjectLabels', boxes: 'subjectBoxes', outline: 'subjectOutline', species: 'speciesBestPicks' };
const isAbort = (error: unknown) => (error as { name?: string } | null)?.name === 'AbortError';

/** A performance mark per model stage answer (where it ran, how long), for the timing specs. Never the photo. */
function markStage(task: AnalyseTask, place: 'device' | 'cloud', ms: number, answered: boolean): void {
  try { performance.mark('v3:analyse', { detail: { task, place, ms: Math.round(ms), answered } }); } catch { /* no performance API */ }
}

/** Below this many preview pixels on its short side, a subject's species is read from a larger picture when there is one. */
export const SMALL_SPECIES_PX = 64;

/** Should the species crop come from a larger picture (the subject is small here and a larger one may exist)? */
export function speciesSource(picture: Pick<PipelinePicture, 'width' | 'height' | 'larger'>, box: UnitBox): boolean {
  return typeof picture.larger === 'function' && Math.min(box.w * picture.width, box.h * picture.height) < SMALL_SPECIES_PX;
}

export function createPipelineRunners(options: RunnerOptions): PipelineRunners {
  const gate = options.gate ?? ((id: string) => gateModel(id));
  const allowed = (stage: ModelStage): PipelineModel | null => PIPELINE_MODELS[stage].find((m) => gate(m.id).ok) ?? null;
  const models: PipelineRunners['models'] = {};
  const usable: NonNullable<PipelineRunners['usable']> = {};
  const cloudLanes: NonNullable<PipelineRunners['cloudLanes']> = {};
  const runners: PipelineRunners = { models, usable, ...(options.cloud ? { cloudLanes } : {}) };
  const cloud = options.cloud ?? null;
  const roleOn = options.personOn ?? personOnOrDefault;

  /** The licence gate and the person's own Models switch, asked before the router is (it decides the rest). */
  const cloudMay = async (task: AnalyseTask, modelId: string): Promise<boolean> => !!cloud && gate(modelId).ok && (await roleOn(STAGE_ROLE[task]));
  /** Would this stage run through the cloud right now (so a stage with no model on this device still runs)? */
  const cloudUsable = (task: AnalyseTask, modelId: string) => async () => (await cloudMay(task, modelId)) && (await cloud!.mayUse(task, modelId));

  /**
   * This device runs each model one photo at a time (one session per model). The scheduler keeps to that for device
   * tasks; a photo in the cloud lane that comes back to this device (the cloud failed, or the router kept it here) waits
   * its turn here, so many cloud photos falling back at once never run one model side by side.
   */
  const turns = new Map<AnalyseTask, Promise<unknown>>();
  const oneAtATime = <T>(task: AnalyseTask, work: () => Promise<T>): Promise<T> => {
    const before = turns.get(task) ?? Promise.resolve();
    const mine = before.catch(() => undefined).then(work);
    const settled = mine.catch(() => undefined);
    turns.set(task, settled);
    void settled.then(() => { if (turns.get(task) === settled) turns.delete(task); });
    return mine;
  };
  /** How wide this model may go in the cloud now: the service's lanes when the router would send it there, else 0. */
  const lanesFor = (task: AnalyseTask, modelId: string) => async () => ((await cloudMay(task, modelId)) && (await cloud!.mayUse(task, modelId)) ? cloud!.lanes() : 0);

  type Extra = Parameters<CloudAnalyser['run']>[3];
  /**
   * One model for one photo: through the router (routeStage 'analyse', runHybrid) when the gate and the person allow the
   * cloud, which runs it on this device whenever it is not routed there or the cloud fails; else on this device. Device
   * times are fed back to the router's estimate.
   */
  async function placed<T>(task: AnalyseTask, modelId: string, picture: PipelinePicture, signal: AbortSignal,
    extra: () => Promise<Extra> | Extra, read: (answer: AnalyseAnswer) => T | null | undefined, onDevice: () => Promise<T | null>): Promise<Placed<T>> {
    const megapixels = (picture.width * picture.height) / 1e6;
    const here = () => oneAtATime(task, async () => {
      signal.throwIfAborted?.();
      const t0 = performance.now();
      const value = await onDevice();
      const ms = performance.now() - t0;
      if (value !== null) cloud?.recordDevice(task, ms, megapixels);
      markStage(task, 'device', ms, value !== null);
      return value;
    });
    if (!(await cloudMay(task, modelId))) return here();
    const t0 = performance.now();
    const out = await cloud!.run(task, modelId, { width: picture.width, height: picture.height, source: picture.source, ...(picture.photoId ? { photoId: picture.photoId } : {}) }, await extra(), read, here, signal);
    if (out.place !== 'cloud') return out.value;
    markStage(task, 'cloud', performance.now() - t0, out.value !== null);
    return out.value === null ? null : new RanInCloud(out.value);
  }

  if (cloud) runners.modelsDone = (picture) => cloud.photoDone(picture.source);

  const boxes = allowed('boxes');
  if (boxes) {
    models.boxes = { id: boxes.id, memoryMB: boxes.memoryMB };
    const deviceUsable = memo(async () => gate(boxes.id).ok && (await personOn('subjectBoxes')) && (await (await import('../../providers/rfDetrDetector')).rfDetrStatus()) === 'ready');
    const viaCloud = cloudUsable('boxes', boxes.id);
    if (cloud) cloudLanes.boxes = lanesFor('boxes', boxes.id);
    usable.boxes = async () => (await deviceUsable()) || (await viaCloud());
    const onDevice = async (picture: PipelinePicture, signal: AbortSignal): Promise<BoxCandidate[] | null> => {
      if (!gate(boxes.id).ok) return null;
      const rf = await import('../../providers/rfDetrDetector');
      if ((await rf.rfDetrStatus().catch(() => 'unavailable')) !== 'ready') return null;
      const found = await rf.findSubjectsRfDetr(drawable(picture), signal);
      const { width, height } = picture;
      return found.filter((d) => d.score >= rf.RFDETR_KEEP_SCORE).map((d) => ({
        label: d.label, score: d.score, box: { x: d.box.x / width, y: d.box.y / height, w: d.box.w / width, h: d.box.h / height },
      }));
    };
    runners.boxes = (picture, signal) => {
      if (!gate(boxes.id).ok) return Promise.resolve(null);
      return placed('boxes', boxes.id, picture, signal, () => ({}), (answer) => answer.results.boxes,
        () => (deviceUsable().then((ok) => (ok ? onDevice(picture, signal) : null))));
    };
  }

  const species = allowed('species');
  if (species) {
    models.species = { id: species.id, memoryMB: species.memoryMB };
    const deviceUsable = memo(async () => gate(species.id).ok && (await personOn('speciesBestPicks')) && (await (await import('../../providers/speciesValidator')).validatorStatus()) === 'ready');
    const viaCloud = cloudUsable('species', species.id);
    if (cloud) cloudLanes.species = lanesFor('species', species.id);
    usable.species = async () => (await deviceUsable()) || (await viaCloud());
    const onDevice = async (picture: PipelinePicture, box: UnitBox, signal: AbortSignal): Promise<SpeciesAnswer | 'unknown' | null> => {
      if (!gate(species.id).ok || !(await deviceUsable())) return null;
      const validator = await import('../../providers/speciesValidator');
      // A small subject (a heron far off) is read from a larger picture of the photo when one is cheap to get, so the
      // species model sees more than a few dozen pixels. Not sure is still "unknown".
      const source = speciesSource(picture, box) ? await picture.larger!().catch(() => null) : null;
      signal?.throwIfAborted?.();
      const from = source ?? picture;
      try {
        const ranked = await validator.rankWithValidator(from.source as Drawable & { width: number; height: number }, squareAround(box, from.width, from.height));
        return ranked ? speciesAnswerFrom(ranked) : null;
      } finally {
        source?.release?.();
      }
    };
    runners.species = (picture, box, signal, hints) => {
      if (!gate(species.id).ok) return Promise.resolve(null);
      return placed<SpeciesAnswer | 'unknown'>('species', species.id, picture, signal, async () => ({
        box, subjectLabels: hints?.labels ?? null, detectorLabel: hints?.subject?.label ?? null, regions: (await import('../../core/speciesRegions')).readSpeciesRegions(),
      }), (answer) => (
        // Skipped by the service (not a living subject): no name, exactly as the device would give none.
        answer.models.species?.state === 'skipped' ? 'unknown' : answer.results.species?.answer ?? undefined
      ), () => onDevice(picture, box, signal));
    };
  }

  const labels = allowed('labels');
  const labelsLoader = PACK_PROVIDERS.labels;
  if (labels && labelsLoader) {
    models.labels = { id: labels.id, memoryMB: labels.memoryMB };
    const deviceUsable = memo(async () => gate(labels.id).ok && (await labelsLoader()).labelsUsable());
    const viaCloud = cloudUsable('labels', labels.id);
    if (cloud) cloudLanes.labels = lanesFor('labels', labels.id);
    usable.labels = async () => (await deviceUsable()) || (await viaCloud());
    runners.labels = (picture, signal, hints) => {
      if (!gate(labels.id).ok) return Promise.resolve(null);
      // An AF point alone is not the subject's extent, so only a detector's box is offered for the crop. (The cloud reads
      // the whole preview; the second reading on a small subject's crop is this device's only, for now.)
      const subjectBox = hints?.subject && hints.subject.source !== 'focus-point' ? hints.subject.box ?? null : null;
      return placed('labels', labels.id, picture, signal, () => ({}), (answer) => answer.results.labels,
        async () => (await labelsLoader()).labelPicture(sized(picture), signal, { subjectBox }));
    };
  }

  const mask = allowed('mask');
  const maskLoader = PACK_PROVIDERS.mask;
  if (mask && maskLoader) {
    models.mask = { id: mask.id, memoryMB: mask.memoryMB };
    const deviceUsable = memo(async () => gate(mask.id).ok && (await maskLoader()).outlineUsable());
    const viaCloud = cloudUsable('outline', mask.id);
    if (cloud) cloudLanes.mask = lanesFor('outline', mask.id);
    usable.mask = async () => (await deviceUsable()) || (await viaCloud());
    runners.mask = async (picture, box, signal, hints) => {
      if (!gate(mask.id).ok) return null;
      if (!box) {
        // No finder box: the masking engine prompts SAM 2.1 with the classical subject's rough box. On this device only
        // (the cloud request needs a box).
        if (!(await deviceUsable())) return null;
        return oneAtATime('outline', async () => {
          const t0 = performance.now();
          const outline = await (await maskLoader()).outlineFromBox(sized(picture), null, { afBox: hints?.focusBox ?? null, signal });
          markStage('outline', 'device', performance.now() - t0, outline !== null);
          return outline ? { ...outline, data: Array.from(outline.data) } : null;
        });
      }
      // A box from the AF point alone covers only what was focused on (an eye, a head): it is the AF area, not the
      // subject's extent, so it is given as the AF area and the masking engine prompts with a point there.
      const afOnly = hints?.subject?.source === 'focus-point';
      const prompt = afOnly ? { afBox: box, score: 0 } : { afBox: hints?.focusBox ?? null, score: hints?.subject?.score || undefined };
      return placed<MaskAlpha>('outline', mask.id, picture, signal, () => ({ box, afBox: prompt.afBox, ...(prompt.score !== undefined ? { score: prompt.score } : {}) }),
        (answer) => answer.results.outline as MaskAlpha | null | undefined, async () => {
        const outline = await (await maskLoader()).outlineFromBox(sized(picture), box, { ...prompt, signal });
        return outline ? { ...outline, data: Array.from(outline.data) } : null;
      });
    };
  }

  // The half-size develop is classical (no model): used only when the RAW provider offers it.
  const halfDevelop = options.halfDevelop === undefined ? findHalfDevelop(rawProvider as unknown as Record<string, unknown>) : options.halfDevelop;
  if (halfDevelop) {
    runners.develop = async (id, signal) => {
      const file = await options.fileOf(id);
      return file ? halfDevelop(file, { signal }) : null;
    };
  }
  if (options.edit) runners.edit = options.edit;
  timed(runners);
  return runners;
}

/**
 * Each model call leaves a `v3:model` performance mark ({ stage, id, ms, answered }), so a browser check
 * (tests/v3-models-real.spec.ts, scripts/v3/measure-packs.mjs) can report load and inference time from the real path.
 * The first call of a stage includes loading its model. Marks only; nothing is sent anywhere.
 */
function timed(runners: PipelineRunners): void {
  const stages = ['labels', 'boxes', 'species', 'mask'] as const;
  for (const stage of stages) {
    const run = runners[stage] as ((...args: unknown[]) => Promise<unknown>) | undefined;
    if (!run) continue;
    const id = runners.models[stage]?.id ?? stage;
    (runners as unknown as Record<string, unknown>)[stage] = async (...args: unknown[]) => {
      const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let answered = false;
      try {
        const answer = await run(...args);
        answered = answer !== null && answer !== undefined;
        return answer;
      } finally {
        try { performance.mark('v3:model', { detail: { stage, id, photo: (args[0] as { name?: string } | undefined)?.name ?? null, ms: Math.round(performance.now() - started), answered } }); } catch { /* no performance marks */ }
      }
    };
  }
}
