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
 * same gate (licence, owner switch, the person's own switch), then whether the cloud is on, confirmed for this window,
 * has the model and is estimated faster; only then is the small preview sent. Any cloud error runs that photo on this
 * device. Cloud answers come back wrapped in RanInCloud, so the pipeline says (and caches) where each one was made.
 */
import type { BoxCandidate, UnitBox } from '../../core/subjectFusion';
import { squareAround } from '../../core/subjectFusion';
import * as rawProvider from '../../providers/rawWasm';
import { gateModel, PIPELINE_MODELS, type GateAnswer, type ModelStage, type PipelineModel } from './pipelineGate';
import { RanInCloud, speciesAnswerFrom, type Label, type MaskAlpha, type Placed, type PipelinePicture, type PipelineRunners, type SpeciesAnswer } from './pipeline';
import { v3Pack, type V3ModelRole } from '../../core/v3ModelPacks';
import type { AnalyseTask } from '../../core/analyseWire';
import type { CloudAnalyser } from '../../providers/cloudAnalyse';

type Drawable = HTMLCanvasElement | ImageBitmap | HTMLImageElement;

/** What the pack door's labels runner (SigLIP 2) and outline runner (SAM 2.1) export (src/providers/v3Models/). */
export interface LabelsProvider {
  labelsUsable(): Promise<boolean>;
  labelPicture(picture: Drawable & { width: number; height: number }, signal?: AbortSignal): Promise<Label[] | null>;
}
export interface MaskProvider {
  outlineUsable(): Promise<boolean>;
  outlineFromBox(picture: Drawable & { width: number; height: number }, box: UnitBox, options?: { afBox?: UnitBox | null; score?: number; signal?: AbortSignal }): Promise<MaskAlpha | null>;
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
  /** The original file of a photo (only read). */
  fileOf(id: string): Blob | null;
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

export function createPipelineRunners(options: RunnerOptions): PipelineRunners {
  const gate = options.gate ?? ((id: string) => gateModel(id));
  const allowed = (stage: ModelStage): PipelineModel | null => PIPELINE_MODELS[stage].find((m) => gate(m.id).ok) ?? null;
  const models: PipelineRunners['models'] = {};
  const usable: NonNullable<PipelineRunners['usable']> = {};
  const runners: PipelineRunners = { models, usable };
  const cloud = options.cloud ?? null;
  const roleOn = options.personOn ?? personOnOrDefault;

  /**
   * May the cloud take this stage for this photo (gate, the person's switch, then the cloud's own conditions)? The speed
   * race applies only when this device could run the model itself (`deviceCan`); otherwise the cloud is the model.
   */
  const cloudMay = async (task: AnalyseTask, modelId: string, picture: { width: number; height: number }, deviceCan: () => Promise<boolean>): Promise<boolean> =>
    !!cloud && gate(modelId).ok && (await roleOn(STAGE_ROLE[task])) && (await cloud.worthSending(task, picture, await deviceCan().catch(() => false)).catch(() => false));
  /** Is the cloud usable for a stage at all right now (so a stage with no model on this device still runs)? */
  const cloudUsable = (task: AnalyseTask, modelId: string, deviceCan: () => Promise<boolean>) => async () => cloudMay(task, modelId, { width: 512, height: 512 }, deviceCan);

  /** The cloud first when it may, the device on any cloud failure; device times are fed back to the estimate. */
  async function placed<T>(task: AnalyseTask, modelId: string, picture: PipelinePicture, signal: AbortSignal, deviceCan: () => Promise<boolean>,
    viaCloud: () => Promise<T | null | undefined>, onDevice: () => Promise<T | null>): Promise<Placed<T>> {
    if (await cloudMay(task, modelId, picture, deviceCan)) {
      const t0 = performance.now();
      try {
        const answer = await viaCloud();
        if (answer !== undefined) { markStage(task, 'cloud', performance.now() - t0, answer !== null); return answer === null ? null : new RanInCloud(answer); }
      } catch (error) { if (isAbort(error)) throw error; }
    }
    signal.throwIfAborted?.();
    const t0 = performance.now();
    const value = await onDevice();
    const ms = performance.now() - t0;
    if (value !== null) cloud?.recordDevice(task, ms);
    markStage(task, 'device', ms, value !== null);
    return value;
  }
  const send = (task: AnalyseTask, picture: PipelinePicture, extra: Parameters<CloudAnalyser['run']>[2], signal: AbortSignal) =>
    cloud!.run(task, { width: picture.width, height: picture.height, source: picture.source }, extra, signal);

  const boxes = allowed('boxes');
  if (boxes) {
    models.boxes = { id: boxes.id, memoryMB: boxes.memoryMB };
    const deviceUsable = memo(async () => gate(boxes.id).ok && (await personOn('subjectBoxes')) && (await (await import('../../providers/rfDetrDetector')).rfDetrStatus()) === 'ready');
    const viaCloud = cloudUsable('boxes', boxes.id, deviceUsable);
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
      return placed('boxes', boxes.id, picture, signal, deviceUsable,
        async () => { const r = await send('boxes', picture, {}, signal); return r ? r.answer.results.boxes ?? null : undefined; },
        () => (deviceUsable().then((ok) => (ok ? onDevice(picture, signal) : null))));
    };
  }

  const species = allowed('species');
  if (species) {
    models.species = { id: species.id, memoryMB: species.memoryMB };
    const deviceUsable = memo(async () => gate(species.id).ok && (await personOn('speciesBestPicks')) && (await (await import('../../providers/speciesValidator')).validatorStatus()) === 'ready');
    const viaCloud = cloudUsable('species', species.id, deviceUsable);
    usable.species = async () => (await deviceUsable()) || (await viaCloud());
    const onDevice = async (picture: PipelinePicture, box: UnitBox): Promise<SpeciesAnswer | 'unknown' | null> => {
      if (!gate(species.id).ok || !(await deviceUsable())) return null;
      const validator = await import('../../providers/speciesValidator');
      const ranked = await validator.rankWithValidator(picture.source as Drawable, squareAround(box, picture.width, picture.height));
      return ranked ? speciesAnswerFrom(ranked) : null;
    };
    runners.species = (picture, box, signal, hints) => {
      if (!gate(species.id).ok) return Promise.resolve(null);
      return placed('species', species.id, picture, signal, deviceUsable, async () => {
        const regions = (await import('../../core/speciesRegions')).readSpeciesRegions();
        const r = await send('species', picture, { box, subjectLabels: hints?.labels ?? null, detectorLabel: hints?.subject?.label ?? null, regions }, signal);
        if (!r) return undefined;
        // Skipped by the service (not a living subject): no name, exactly as the device would give none.
        return r.answer.models.species?.state === 'skipped' ? 'unknown' as const : r.answer.results.species?.answer ?? undefined;
      }, () => onDevice(picture, box));
    };
  }

  const labels = allowed('labels');
  const labelsLoader = PACK_PROVIDERS.labels;
  if (labels && labelsLoader) {
    models.labels = { id: labels.id, memoryMB: labels.memoryMB };
    const deviceUsable = memo(async () => gate(labels.id).ok && (await labelsLoader()).labelsUsable());
    const viaCloud = cloudUsable('labels', labels.id, deviceUsable);
    usable.labels = async () => (await deviceUsable()) || (await viaCloud());
    runners.labels = (picture, signal) => {
      if (!gate(labels.id).ok) return Promise.resolve(null);
      return placed('labels', labels.id, picture, signal, deviceUsable,
        async () => { const r = await send('labels', picture, {}, signal); return r ? r.answer.results.labels ?? null : undefined; },
        async () => (await labelsLoader()).labelPicture(sized(picture), signal));
    };
  }

  const mask = allowed('mask');
  const maskLoader = PACK_PROVIDERS.mask;
  if (mask && maskLoader) {
    models.mask = { id: mask.id, memoryMB: mask.memoryMB };
    const deviceUsable = memo(async () => gate(mask.id).ok && (await maskLoader()).outlineUsable());
    const viaCloud = cloudUsable('outline', mask.id, deviceUsable);
    usable.mask = async () => (await deviceUsable()) || (await viaCloud());
    runners.mask = (picture, box, signal, hints) => {
      if (!gate(mask.id).ok) return Promise.resolve(null);
      // A box from the AF point alone covers only what was focused on (an eye, a head): it is the AF area, not the
      // subject's extent, so it is given as the AF area and the masking engine prompts with a point there.
      const afOnly = hints?.subject?.source === 'focus-point';
      const prompt = afOnly ? { afBox: box, score: 0 } : { afBox: hints?.focusBox ?? null, score: hints?.subject?.score || undefined };
      return placed('outline', mask.id, picture, signal, deviceUsable, async () => {
        const r = await send('outline', picture, { box, afBox: prompt.afBox, ...(prompt.score !== undefined ? { score: prompt.score } : {}) }, signal);
        return r ? (r.answer.results.outline as MaskAlpha | null | undefined) ?? null : undefined;
      }, async () => {
        const outline = await (await maskLoader()).outlineFromBox(sized(picture), box, { ...prompt, signal });
        return outline ? { ...outline, data: Array.from(outline.data) } : null;
      });
    };
  }

  // The half-size develop is classical (no model): used only when the RAW provider offers it.
  const halfDevelop = options.halfDevelop === undefined ? findHalfDevelop(rawProvider as unknown as Record<string, unknown>) : options.halfDevelop;
  if (halfDevelop) {
    runners.develop = async (id, signal) => {
      const file = options.fileOf(id);
      return file ? halfDevelop(file, { signal }) : null;
    };
  }
  if (options.edit) runners.edit = options.edit;
  return runners;
}
