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
 */
import type { BoxCandidate, UnitBox } from '../../core/subjectFusion';
import { squareAround } from '../../core/subjectFusion';
import * as rawProvider from '../../providers/rawWasm';
import { gateModel, PIPELINE_MODELS, type GateAnswer, type ModelStage, type PipelineModel } from './pipelineGate';
import { speciesAnswerFrom, type Label, type MaskAlpha, type PipelinePicture, type PipelineRunners, type SpeciesAnswer } from './pipeline';

type Drawable = HTMLCanvasElement | ImageBitmap | HTMLImageElement;

/** What the pack door's labels runner (SigLIP 2) and outline runner (SAM 2.1) export (src/providers/v3Models/). */
export interface LabelsProvider {
  labelsUsable(): Promise<boolean>;
  labelPicture(picture: Drawable & { width: number; height: number }, signal?: AbortSignal, options?: { subjectBox?: UnitBox | null }): Promise<Label[] | null>;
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
  /** The original file of a photo (only read); a linked original on the desktop app is read when asked for. */
  fileOf(id: string): Blob | null | Promise<Blob | null>;
  /** The automatic edit, when the engine hands it to the pipeline. */
  edit?: PipelineRunners['edit'];
  /** For tests: the half-size develop (null: none). Default: feature-detected on the RAW provider. */
  halfDevelop?: HalfDevelop | null;
  /** For tests: the gate. */
  gate?: (id: string) => GateAnswer;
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
  const runners: PipelineRunners = { models, usable };

  const boxes = allowed('boxes');
  if (boxes) {
    models.boxes = { id: boxes.id, memoryMB: boxes.memoryMB };
    usable.boxes = memo(async () => gate(boxes.id).ok && (await personOn('subjectBoxes')) && (await (await import('../../providers/rfDetrDetector')).rfDetrStatus()) === 'ready');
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
    usable.species = memo(async () => gate(species.id).ok && (await personOn('speciesBestPicks')) && (await (await import('../../providers/speciesValidator')).validatorStatus()) === 'ready');
    runners.species = async (picture, box, signal): Promise<SpeciesAnswer | 'unknown' | null> => {
      if (!gate(species.id).ok) return null;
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
  }

  const labels = allowed('labels');
  const labelsLoader = PACK_PROVIDERS.labels;
  if (labels && labelsLoader) {
    models.labels = { id: labels.id, memoryMB: labels.memoryMB };
    usable.labels = memo(async () => gate(labels.id).ok && (await labelsLoader()).labelsUsable());
    runners.labels = async (picture, signal, hints) => {
      if (!gate(labels.id).ok) return null;
      // An AF point alone is not the subject's extent, so only a detector's box is offered for the crop.
      const subjectBox = hints?.subject && hints.subject.source !== 'focus-point' ? hints.subject.box ?? null : null;
      return (await labelsLoader()).labelPicture(sized(picture), signal, { subjectBox });
    };
  }

  const mask = allowed('mask');
  const maskLoader = PACK_PROVIDERS.mask;
  if (mask && maskLoader) {
    models.mask = { id: mask.id, memoryMB: mask.memoryMB };
    usable.mask = memo(async () => gate(mask.id).ok && (await maskLoader()).outlineUsable());
    runners.mask = async (picture, box, signal, hints) => {
      if (!gate(mask.id).ok) return null;
      // A box from the AF point alone covers only what was focused on (an eye, a head): it is the AF area, not the
      // subject's extent, so it is given as the AF area and the masking engine prompts with a point there.
      const afOnly = hints?.subject?.source === 'focus-point';
      const provider = await maskLoader();
      const outline = afOnly
        ? await provider.outlineFromBox(sized(picture), box, { afBox: box, score: 0, signal })
        : await provider.outlineFromBox(sized(picture), box, { afBox: hints?.focusBox ?? null, score: hints?.subject?.score || undefined, signal });
      return outline ? { ...outline, data: Array.from(outline.data) } : null;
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
