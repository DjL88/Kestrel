/**
 * Cloud "analyse": the device's own model stages (src/v3/engine/pipelineRunners.ts), run natively on the small preview
 * the device already made. Same pinned models (analyseModels.ts), the same shared maths for every step before and after
 * the model (src/core: SigLIP 2 labels, RF-DETR decode, SAM 2.1 prompt, refine and outline grid, BioCLIP 2 ranking), so
 * the answers match the device's within resizing tolerance. Results only go back; nothing is kept or logged.
 *
 * Models load once per process, after their files' SHA-256 is checked; a model with no checked copy is reported as
 * unavailable for that task (the app then runs it on the device). Photos are bounded by `slots` at once, with a short
 * queue; more are told the service is busy before their bytes are read (`admit`).
 */
import { readFile } from 'node:fs/promises';
import { availableParallelism, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  ANALYSE_PROTOCOL, livingSubjectFrom, speciesShortlistFrom, type AnalyseAbout, type AnalyseAnswer, type AnalyseModelFact, type AnalyseRequestHeader, type AnalyseTask,
} from '../../../src/core/analyseWire';
import { findSubjectClassical } from '../../../src/core/classicalSubject';
import { mergeDetections, tilePlan } from '../../../src/core/objectDetection';
import { decodeRfDetr, rfDetrInput, RFDETR_INPUT, RFDETR_KEEP_SCORE } from '../../../src/core/rfDetr';
import { readSam2Answer, sam2PixelValuesFrom, sam2Points, SAM2_INPUT } from '../../../src/core/sam2';
import { speciesLabelsForRegions } from '../../../src/core/speciesArea';
import { decodeVector, normalise, rankSpecies, type SpeciesLabel } from '../../../src/core/speciesMatch';
import { SPECIES_MODEL, preprocessSpecies } from '../../../src/core/speciesModel';
import { normaliseRegions, DEFAULT_SPECIES_REGIONS } from '../../../src/core/speciesRegions';
import { checkGroupLabels, checkValidatorLabels, groupFileNames } from '../../../src/core/speciesValidator';
import { squareAround } from '../../../src/core/subjectFusion';
import { labelsFromReading, readLabels, siglip2PixelValues, SIGLIP2_INPUT, type LabelVectorFile } from '../../../src/core/subjectLabels';
import { fuseSubjectBox, grownPromptBox, outlineGridFrom, refineSubjectMask, samPromptFor, type FusedBox } from '../../../src/core/subjectMaskFusion';
import { analyseCatalogue, modelPresent, pathOf, type ServiceModel } from './analyseModels';
import { AnalyseRefusal, decodePreview, drawScaled, type Rgba } from './analysePixels';

export { AnalyseRefusal } from './analysePixels';

/** One loaded graph: feeds in (typed arrays and their shapes), named outputs back. */
export interface GraphSession {
  run(feeds: Record<string, { data: Float32Array | BigInt64Array; dims: readonly number[] }>, outputs?: readonly string[]): Promise<Record<string, { data: Float32Array; dims: readonly number[] }>>;
}

/** Loads a model's graphs from checked files on disk (onnxruntime-node in production; stand-ins in tests). */
export interface AnalyseRuntime {
  /** `graphs` maps a graph name to its model file path (external data sits beside it under the name the graph expects). */
  load(model: ServiceModel, graphs: Record<string, string>): Promise<Record<string, GraphSession>>;
}

/** The graphs each task's model has, by the pinned file role holding each. */
const GRAPHS: Record<AnalyseTask, Record<string, string>> = {
  labels: { model: 'model' }, boxes: { model: 'model' }, outline: { encoder: 'encoder', decoder: 'decoder' }, species: { model: 'model' },
};

interface Loaded { sessions: Record<string, GraphSession>; species?: { uk: SpeciesLabel[]; world: SpeciesLabel[]; groups: SpeciesLabel[][] } }

/** Times a box that cut the subject is grown and asked again (src/providers/sam2Mask.ts MAX_BOX_GROWTH). */
const MAX_BOX_GROWTH = 2;

export interface AnalyserOptions {
  dir: string;
  runtime: AnalyseRuntime;
  catalogue?: ServiceModel[];
  /** Photos analysed at once. Default: by CPUs and memory (analyseSlots). */
  slots?: number;
  /** Photos allowed to wait beyond those running. Default: 2 per slot. */
  maxWaiting?: number;
  /** SigLIP 2's label vectors (committed in the app); default read from src/assets/siglip2/vectors.json. */
  labelVectors?: () => Promise<LabelVectorFile>;
  now?: () => number;
}

/**
 * Photos at once: every model together needs about 3.8 GB resident once loaded (shared by every photo), and each photo
 * in flight about 300 MB of working memory (SAM 2.1's embeddings, the preview at 1024). Never more than the CPUs.
 */
export function analyseSlots(input: { cpus?: number; memoryBytes?: number; modelsMB?: number } = {}): number {
  const cpus = input.cpus ?? availableParallelism();
  const memoryMB = (input.memoryBytes ?? totalmem()) / 1_048_576;
  const free = memoryMB - (input.modelsMB ?? 3800) - 512;
  return Math.max(1, Math.min(cpus, Math.floor(free / 300)));
}

const defaultVectors = async (): Promise<LabelVectorFile> =>
  JSON.parse(await readFile(fileURLToPath(new URL('../../../src/assets/siglip2/vectors.json', import.meta.url)), 'utf8')) as LabelVectorFile;

export class Analyser {
  readonly slots: number;
  private readonly maxWaiting: number;
  private readonly catalogue: ServiceModel[];
  private readonly loads = new Map<string, Promise<Loaded>>();
  private readonly firstLoadMs = new Map<string, number>();
  private readonly present = new Map<string, Promise<boolean>>();
  private readonly lastRunMs = new Map<AnalyseTask, number>();
  private running = 0;
  private waiting: (() => void)[] = [];
  private admitted = 0;
  private vectors: Promise<LabelVectorFile> | null = null;
  private readonly now: () => number;

  constructor(private readonly options: AnalyserOptions) {
    this.catalogue = options.catalogue ?? analyseCatalogue();
    this.slots = Math.max(1, Math.floor(options.slots ?? analyseSlots()));
    this.maxWaiting = options.maxWaiting ?? this.slots * 2;
    this.now = options.now ?? (() => performance.now());
  }

  private modelFor(task: AnalyseTask) { return this.catalogue.find((m) => m.task === task) ?? null; }

  /** Is the model's every file present and matching its pin? Asked once per process (and again after a failed load). */
  available(task: AnalyseTask): Promise<boolean> {
    const model = this.modelFor(task);
    if (!model) return Promise.resolve(false);
    let known = this.present.get(model.id);
    if (!known) { known = modelPresent(this.options.dir, model); this.present.set(model.id, known); }
    return known;
  }

  private readonly known = new Set<string>();

  /** Forget what is known about which files are present (after a fetch), and check again. */
  refresh(): Promise<AnalyseAbout> { for (const [id] of this.present) if (!this.loads.has(id)) this.present.delete(id); return this.about(); }

  /**
   * Load every present model now (at start), so no photo waits for a model to load: a first SAM 2.1 call that loads it
   * takes 5-12 s, which the app's router would time out and run on the device. Returns the load time per model id.
   */
  async preload(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const model of this.catalogue) {
      if (!(await this.available(model.task))) continue;
      try { await this.load(model); out[model.id] = this.firstLoadMs.get(model.id) ?? 0; } catch { /* reported unavailable on use */ }
    }
    return out;
  }

  /**
   * The model ids found present by the last check (`about()` or `refresh()`), for GET /v1/about's `models`, which the
   * app's router (routeStage 'analyse') reads. Empty until the first check has finished.
   */
  presentModels(): string[] { return this.catalogue.filter((m) => this.known.has(m.id)).map((m) => m.id); }

  async about(): Promise<AnalyseAbout> {
    const models = await Promise.all(this.catalogue.map(async (m) => ({
      task: m.task, id: m.id, available: await this.available(m.task), version: m.version, msPerPhoto: this.lastRunMs.get(m.task) ?? null,
    })));
    this.known.clear();
    for (const m of models) if (m.available) this.known.add(m.id);
    return { protocol: ANALYSE_PROTOCOL, concurrency: this.slots, models };
  }

  /**
   * A place for one photo, asked before its bytes are read: a release function, or null when the service is busy (more
   * than `slots` running and `maxWaiting` waiting).
   */
  admit(): (() => void) | null {
    if (this.admitted >= this.slots + this.maxWaiting) return null;
    this.admitted += 1;
    let done = false;
    return () => { if (!done) { done = true; this.admitted -= 1; } };
  }

  private async slot(): Promise<() => void> {
    if (this.running >= this.slots) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.running += 1;
    return () => { this.running -= 1; this.waiting.shift()?.(); };
  }

  private load(model: ServiceModel): Promise<Loaded> {
    let loading = this.loads.get(model.id);
    if (loading) return loading;
    loading = (async () => {
      const started = this.now();
      // Checked again at load: a file changed on disk since start is refused, never run.
      if (!(await modelPresent(this.options.dir, model))) throw new AnalyseRefusal('UNAVAILABLE', 'This model is not available here.', 503);
      const graphs = Object.fromEntries(Object.entries(GRAPHS[model.task]).map(([graph, role]) => {
        const pinned = model.files.find((f) => f.role === role)!;
        return [graph, pathOf(this.options.dir, model, pinned)];
      }));
      const sessions = await this.options.runtime.load(model, graphs);
      const loaded: Loaded = { sessions };
      if (model.task === 'species') {
        const read = async (role: string) => JSON.parse(await readFile(pathOf(this.options.dir, model, model.files.find((f) => f.role === role)!), 'utf8')) as unknown;
        const labels = checkValidatorLabels(await read('labels'));
        const groups = await Promise.all(groupFileNames(Object.fromEntries(model.files.map((f) => [f.role, f]))).map(async (role) => checkGroupLabels(await read(role))));
        loaded.species = { uk: labels.uk, world: labels.world, groups };
      }
      this.firstLoadMs.set(model.id, Math.round(this.now() - started));
      return loaded;
    })();
    loading.catch(() => { this.loads.delete(model.id); this.present.delete(model.id); });
    this.loads.set(model.id, loading);
    return loading;
  }

  private fact(model: ServiceModel, state: AnalyseModelFact['state'], runMs?: number, loadMs?: number): AnalyseModelFact {
    return {
      id: model.id, version: model.version, state, sha256: Object.fromEntries(model.files.map((f) => [f.role, f.sha256])),
      ...(loadMs !== undefined ? { loadMs } : {}), ...(runMs !== undefined ? { runMs } : {}),
    };
  }

  /** One photo: every task asked for, in the device's order (labels and boxes, then species, then the outline). */
  async analyse(header: AnalyseRequestHeader, image: Uint8Array): Promise<AnalyseAnswer> {
    const asked = this.now();
    const release = await this.slot();
    try {
      const t0 = this.now();
      const queuedMs = Math.round(t0 - asked);
      const picture = decodePreview(header.image, image);
      const decodeMs = Math.round(this.now() - t0);
      const answer: AnalyseAnswer = { protocol: ANALYSE_PROTOCOL, keptCopy: false, results: {}, models: {}, timings: { decodeMs, totalMs: 0, queuedMs } };
      const order: AnalyseTask[] = (['labels', 'boxes', 'species', 'outline'] as const).filter((t) => header.tasks.includes(t));
      for (const task of order) {
        const model = this.modelFor(task);
        if (!model || !(await this.available(task))) {
          answer.results[task] = null;
          if (model) answer.models[task] = this.fact(model, 'unavailable');
          continue;
        }
        if (task === 'species') {
          const labels = answer.results.labels !== undefined ? answer.results.labels : header.subjectLabels ?? null;
          if (!livingSubjectFrom(labels, header.detectorLabel ?? null)) { answer.results.species = null; answer.models.species = this.fact(model, 'skipped'); continue; }
        }
        const firstLoad = !this.loads.has(model.id);
        let loaded: Loaded;
        try { loaded = await this.load(model); } catch {
          answer.results[task] = null;
          answer.models[task] = this.fact(model, 'unavailable');
          continue;
        }
        const started = this.now();
        try {
          await this.runTask(task, loaded, picture, header, answer);
          const runMs = Math.round(this.now() - started);
          this.lastRunMs.set(task, runMs);
          answer.models[task] = this.fact(model, 'ran', runMs, firstLoad ? this.firstLoadMs.get(model.id) ?? 0 : 0);
        } catch {
          // Never the error text: it could describe the photo. The app runs this task on the device instead.
          answer.results[task] = null;
          answer.models[task] = this.fact(model, 'failed');
        }
      }
      answer.timings.totalMs = Math.round(this.now() - t0);
      return answer;
    } finally {
      release();
    }
  }

  private async runTask(task: AnalyseTask, loaded: Loaded, picture: Rgba, header: AnalyseRequestHeader, answer: AnalyseAnswer): Promise<void> {
    const { width, height } = picture;
    switch (task) {
      case 'labels': {
        this.vectors ??= (this.options.labelVectors ?? defaultVectors)();
        const vectors = await this.vectors;
        const rgba = drawScaled(picture, 0, 0, width, height, SIGLIP2_INPUT, SIGLIP2_INPUT);
        const out = await loaded.sessions.model.run({ pixel_values: { data: siglip2PixelValues(rgba), dims: [1, 3, SIGLIP2_INPUT, SIGLIP2_INPUT] } }, ['pooler_output']);
        const pooled = out.pooler_output;
        if (!pooled || pooled.data.length !== vectors.dim) throw new Error('unexpected output');
        answer.results.labels = labelsFromReading(readLabels(pooled.data, vectors));
        return;
      }
      case 'boxes': {
        const found = [];
        for (const tile of tilePlan(width, height)) {
          const rgba = drawScaled(picture, tile.x, tile.y, tile.w, tile.h, RFDETR_INPUT, RFDETR_INPUT);
          const out = await loaded.sessions.model.run({ pixel_values: { data: rfDetrInput(rgba), dims: [1, 3, RFDETR_INPUT, RFDETR_INPUT] } }, ['logits', 'pred_boxes']);
          found.push(...decodeRfDetr(out.logits.data, out.pred_boxes.data, tile));
        }
        answer.results.boxes = mergeDetections(found).filter((d) => d.score >= RFDETR_KEEP_SCORE).map((d) => ({
          label: d.label, score: d.score, box: { x: d.box.x / width, y: d.box.y / height, w: d.box.w / width, h: d.box.h / height },
        }));
        return;
      }
      case 'species': {
        const species = loaded.species!;
        const crop = squareAround(header.box!, width, height);
        const size = SPECIES_MODEL.size;
        const rgba = drawScaled(picture, crop.x, crop.y, crop.size, crop.size, size, size);
        const out = await loaded.sessions.model.run({ pixel_values: { data: preprocessSpecies(rgba, size), dims: [1, 3, size, size] } }, ['embedding']);
        const embedding = normalise(Float32Array.from(out.embedding.data));
        const regions = header.regions?.length ? normaliseRegions(header.regions) : [...DEFAULT_SPECIES_REGIONS];
        const names = speciesLabelsForRegions(species.uk, species.world, species.groups, regions);
        const ranked = rankSpecies(embedding, names, names.map(decodeVector));
        answer.results.species = speciesShortlistFrom(ranked);
        return;
      }
      case 'outline': {
        answer.results.outline = await this.outline(loaded, picture, header);
        return;
      }
    }
  }

  /** src/providers/sam2Mask.ts autoSubjectMask with the pack ready, as src/providers/v3Models/sam21Outline.ts asks it. */
  private async outline(loaded: Loaded, picture: Rgba, header: AnalyseRequestHeader): Promise<AnalyseAnswer['results']['outline']> {
    const { rgba, width, height } = picture;
    const afBox = header.afBox ?? null;
    const classical = findSubjectClassical({ rgba, width, height, focusBox: afBox });
    const prompt = fuseSubjectBox({ afBox, detections: [{ box: header.box!, score: header.score ?? 0.9 }], classical });
    if (!prompt) return null;
    const enc = await loaded.sessions.encoder.run({ pixel_values: { data: sam2PixelValuesFrom(rgba, width, height), dims: [1, 3, SAM2_INPUT, SAM2_INPUT] } },
      ['image_embeddings.0', 'image_embeddings.1', 'image_embeddings.2']);
    const size = { w: width, h: height };
    const ask = async (fused: FusedBox) => {
      const feeds = sam2Points(samPromptFor(fused, width, height), size);
      if (!feeds) return refineSubjectMask({ rgba, width, height, sam: null, prompt: fused, classical, afBox });
      const out = await loaded.sessions.decoder.run({
        'image_embeddings.0': enc['image_embeddings.0'], 'image_embeddings.1': enc['image_embeddings.1'], 'image_embeddings.2': enc['image_embeddings.2'],
        input_points: { data: feeds.points, dims: [1, 1, feeds.count, 2] },
        input_labels: { data: feeds.labels, dims: [1, 1, feeds.count] },
        input_boxes: { data: new Float32Array(0), dims: [1, 0, 4] },
      }, ['iou_scores', 'pred_masks', 'object_score_logits']);
      return refineSubjectMask({ rgba, width, height, sam: readSam2Answer(out), prompt: fused, classical, afBox });
    };
    let fused = prompt;
    let best = await ask(fused);
    for (let round = 0; round < MAX_BOX_GROWTH && best?.method === 'sam2.1'; round += 1) {
      const grown = grownPromptBox(fused, best.weights, width, height);
      if (!grown) break;
      const next = await ask(grown);
      if (!next || next.method !== 'sam2.1' || next.confidence === 'low') break;
      fused = grown;
      best = next;
    }
    if (!best || best.method !== 'sam2.1' || best.confidence === 'low') return null;
    const grid = outlineGridFrom(best, width, height);
    return { width: grid.width, height: grid.height, data: Array.from(grid.data), ...(grid.confidence ? { confidence: grid.confidence } : {}) };
  }
}
