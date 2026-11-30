/**
 * The ONE place V3 reaches a learned model (noModels.test.ts enforces it). Every model is loaded lazily, by a dynamic
 * import of V2's own provider, and only after the licence gate (pipelineGate.ts) says yes, at each call, so an owner
 * switch takes effect at once. Providers keep one session per model (in its own worker where the provider has one), so
 * a model is loaded once and reused for every photo. Weights come only through the providers' opt-in, SHA-256-pinned
 * packs (src/core/optionalModels.ts); nothing here fetches a file.
 *
 * A runner returns null when its model is not usable here (refused, not installed, not offered on this device); the
 * pipeline then uses the classical answer.
 */
import type { BoxCandidate, UnitBox } from '../../core/subjectFusion';
import { squareAround } from '../../core/subjectFusion';
import * as rawProvider from '../../providers/rawWasm';
import { gateModel, PIPELINE_MODELS, type GateAnswer, type ModelStage, type PipelineModel } from './pipelineGate';
import { speciesAnswerFrom, type Label, type MaskAlpha, type PipelinePicture, type PipelineRunners, type SpeciesAnswer } from './pipeline';

type Drawable = HTMLCanvasElement | ImageBitmap | HTMLImageElement;

/** What a labels provider (SigLIP 2) or mask provider (SAM 2.1) module exports, for when their packs land. */
export interface LabelsProvider { labelPicture(picture: Drawable, signal?: AbortSignal): Promise<Label[] | null> }
export interface MaskProvider { maskFromBox(picture: Drawable, box: UnitBox, signal?: AbortSignal): Promise<MaskAlpha | null> }

/**
 * Loaders for the stages whose providers are not in the repository yet. Each stays null (classical) until its pack's
 * provider lands with a licence entry; then it is one line here, e.g. `() => import('../../providers/siglipLabels')`.
 */
export const PENDING_PROVIDERS: { labels: (() => Promise<LabelsProvider>) | null; mask: (() => Promise<MaskProvider>) | null } = {
  labels: null,
  mask: null,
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
}

const drawable = (picture: PipelinePicture) => picture.source as Drawable;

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

export function createPipelineRunners(options: RunnerOptions): PipelineRunners {
  const gate = options.gate ?? ((id: string) => gateModel(id));
  const allowed = (stage: ModelStage): PipelineModel | null => PIPELINE_MODELS[stage].find((m) => gate(m.id).ok) ?? null;
  const models: PipelineRunners['models'] = {};
  const usable: NonNullable<PipelineRunners['usable']> = {};
  const runners: PipelineRunners = { models, usable };

  const boxes = allowed('boxes');
  if (boxes) {
    models.boxes = { id: boxes.id, memoryMB: boxes.memoryMB };
    usable.boxes = memo(async () => gate(boxes.id).ok && (await (await import('../../providers/rfDetrDetector')).rfDetrStatus()) === 'ready');
    runners.boxes = async (picture, signal): Promise<BoxCandidate[] | null> => {
      if (!gate(boxes.id).ok) return null;
      const rf = await import('../../providers/rfDetrDetector');
      if ((await rf.rfDetrStatus().catch(() => 'unavailable')) !== 'ready') return null;
      const found = await rf.findSubjectsRfDetr(drawable(picture), signal);
      const { width, height } = picture;
      return found.filter((d) => d.score >= rf.RFDETR_KEEP_SCORE).map((d) => ({
        label: d.label, score: d.score, box: { x: d.box.x / width, y: d.box.y / height, w: d.box.w / width, h: d.box.h / height },
      }));
    };
  }

  const species = allowed('species');
  if (species) {
    models.species = { id: species.id, memoryMB: species.memoryMB };
    usable.species = memo(async () => gate(species.id).ok && (await (await import('../../providers/speciesValidator')).validatorStatus()) === 'ready');
    runners.species = async (picture, box): Promise<SpeciesAnswer | 'unknown' | null> => {
      if (!gate(species.id).ok) return null;
      const validator = await import('../../providers/speciesValidator');
      const ranked = await validator.rankWithValidator(picture.source as Drawable, squareAround(box, picture.width, picture.height));
      return ranked ? speciesAnswerFrom(ranked) : null;
    };
  }

  const labels = allowed('labels');
  const labelsLoader = PENDING_PROVIDERS.labels;
  if (labels && labelsLoader) {
    models.labels = { id: labels.id, memoryMB: labels.memoryMB };
    runners.labels = async (picture, signal) => (gate(labels.id).ok ? (await labelsLoader()).labelPicture(drawable(picture), signal) : null);
  }

  const mask = allowed('mask');
  const maskLoader = PENDING_PROVIDERS.mask;
  if (mask && maskLoader) {
    models.mask = { id: mask.id, memoryMB: mask.memoryMB };
    runners.mask = async (picture, box, signal) => (gate(mask.id).ok ? (await maskLoader()).maskFromBox(drawable(picture), box, signal) : null);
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
