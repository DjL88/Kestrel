/**
 * The fixed subject label set for the SigLIP 2 subject-labels pack (src/core/optionalModels.ts SIGLIP2_BASE), and the pure
 * maths to read a picture vector against it. Pure: no runtime, no model file. The label text embeddings are made once in
 * Node by scripts/models/make-siglip2-label-vectors.ts and kept in src/assets/siglip2/vectors.json, so the app only runs
 * the image encoder.
 *
 * Honest by construction: the result is a ranking with a margin, never a species, and "unknown" when the best label does
 * not clear the runner-up by `SIGLIP2_MIN_MARGIN` or does not reach `SIGLIP2_MIN_COSINE`. Calibrated probabilities need
 * SigLIP 2's logit scale and bias, which the image-only ONNX export does not carry; until they are measured the
 * thresholds below are conservative cosine cut-offs, not probabilities.
 */
export type SubjectLabelGroup = 'bird' | 'animal' | 'insect' | 'vehicle' | 'person' | 'plant' | 'scene';

export interface SubjectLabel {
  /** Stable id, stored with a photo's labels. Never rename. */
  id: string;
  group: SubjectLabelGroup;
  /** The noun phrase the prompt is built from. */
  phrase: string;
}

/** The owner's label list (30 Nov 2026), in order. Changing it means re-running the vector script. */
export const SIGLIP2_LABELS: readonly SubjectLabel[] = [
  { id: 'bird', group: 'bird', phrase: 'a bird' },
  { id: 'raptor', group: 'bird', phrase: 'a bird of prey' },
  { id: 'seabird', group: 'bird', phrase: 'a seabird' },
  { id: 'waterbird', group: 'bird', phrase: 'a water bird' },
  { id: 'songbird', group: 'bird', phrase: 'a small songbird' },
  { id: 'mammal', group: 'animal', phrase: 'a wild mammal' },
  { id: 'insect', group: 'insect', phrase: 'an insect' },
  { id: 'butterfly', group: 'insect', phrase: 'a butterfly' },
  { id: 'aircraft', group: 'vehicle', phrase: 'an aircraft' },
  { id: 'helicopter', group: 'vehicle', phrase: 'a helicopter' },
  { id: 'vehicle', group: 'vehicle', phrase: 'a car' },
  { id: 'boat', group: 'vehicle', phrase: 'a boat' },
  { id: 'train', group: 'vehicle', phrase: 'a train' },
  { id: 'person', group: 'person', phrase: 'a person' },
  { id: 'dog', group: 'animal', phrase: 'a dog' },
  { id: 'cat', group: 'animal', phrase: 'a cat' },
  { id: 'horse', group: 'animal', phrase: 'a horse' },
  { id: 'landscape', group: 'scene', phrase: 'a landscape' },
  { id: 'seascape', group: 'scene', phrase: 'the sea' },
  { id: 'sky', group: 'scene', phrase: 'the sky' },
  { id: 'flower', group: 'plant', phrase: 'a flower' },
  { id: 'plant', group: 'plant', phrase: 'a plant' },
  { id: 'building', group: 'scene', phrase: 'a building' },
  { id: 'night-sky', group: 'scene', phrase: 'the night sky with stars' },
];

/** SigLIP's own zero-shot template ("this is a photo of …"). */
export const SIGLIP2_PROMPT = (label: Pick<SubjectLabel, 'phrase'>): string => `this is a photo of ${label.phrase}.`;

/** Below this cosine the best label is not trusted at all. Conservative until measured on the labelled fixtures. */
export const SIGLIP2_MIN_COSINE = 0.06;
/** The best label must beat the runner-up by this much, unless both are in the same group (then the group is the answer). */
export const SIGLIP2_MIN_MARGIN = 0.01;

export interface LabelVectorFile {
  model: string;
  revision: string;
  textModelSha256: string;
  dim: number;
  labels: { id: string; group: string; prompt: string; v: number[] }[];
}

export interface LabelScore { id: string; group: SubjectLabelGroup; cosine: number }
export type LabelReading =
  | { kind: 'label'; best: LabelScore; runnerUp: LabelScore | null; ranked: LabelScore[] }
  | { kind: 'group'; group: SubjectLabelGroup; ranked: LabelScore[] }
  | { kind: 'unknown'; ranked: LabelScore[] };

/** Is the vector file the one made from this label list (same ids, same order, same prompts, equal lengths)? */
export function vectorFileMatches(file: LabelVectorFile, labels: readonly SubjectLabel[] = SIGLIP2_LABELS): boolean {
  return file.labels.length === labels.length && file.labels.every((entry, i) =>
    entry.id === labels[i].id && entry.group === labels[i].group && entry.prompt === SIGLIP2_PROMPT(labels[i]) && entry.v.length === file.dim);
}

const unit = (v: ArrayLike<number>): number[] => {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
  const n = Math.sqrt(sum) || 1;
  return Array.from(v, (x) => x / n);
};

/** Rank the labels for one picture vector (SigLIP 2 `pooler_output`). Never claims more than the margin supports. */
export function readLabels(picture: ArrayLike<number>, file: LabelVectorFile, labels: readonly SubjectLabel[] = SIGLIP2_LABELS): LabelReading {
  if (!vectorFileMatches(file, labels) || picture.length !== file.dim) return { kind: 'unknown', ranked: [] };
  const p = unit(picture);
  const ranked = file.labels.map((entry, i) => {
    let dot = 0;
    for (let k = 0; k < p.length; k++) dot += p[k] * entry.v[k];
    return { id: entry.id, group: labels[i].group, cosine: dot };
  }).sort((a, b) => b.cosine - a.cosine);
  const [best, runnerUp] = ranked;
  if (!best || best.cosine < SIGLIP2_MIN_COSINE) return { kind: 'unknown', ranked };
  if (!runnerUp || best.cosine - runnerUp.cosine >= SIGLIP2_MIN_MARGIN) return { kind: 'label', best, runnerUp: runnerUp ?? null, ranked };
  if (best.group === runnerUp.group) return { kind: 'group', group: best.group, ranked };
  return { kind: 'unknown', ranked };
}

/** SigLIP 2 ViT-B/16's input edge: the picture is resized (squashed, no crop, as its processor does) to 224 x 224. */
export const SIGLIP2_INPUT = 224;

/**
 * The model input from a picture already drawn at SIGLIP2_INPUT x SIGLIP2_INPUT (RGBA): channels first, rescaled to
 * 0..1 and normalised with SigLIP's mean and standard deviation of 0.5 (preprocessor_config.json), so -1..1.
 */
export function siglip2PixelValues(rgba: ArrayLike<number>, edge = SIGLIP2_INPUT): Float32Array {
  const plane = edge * edge;
  if (rgba.length < plane * 4) throw new Error('The picture for subject labels has the wrong size.');
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    out[i] = rgba[i * 4] / 127.5 - 1;
    out[plane + i] = rgba[i * 4 + 1] / 127.5 - 1;
    out[2 * plane + i] = rgba[i * 4 + 2] / 127.5 - 1;
  }
  return out;
}

/** How many ranked labels are kept with a photo (the best, then close runners-up, for review only). */
export const KEPT_LABELS = 3;

/**
 * A reading as the short list V3 keeps per photo ({ label, score }, best first). A clear label leads; a group answer is
 * the group's name alone; 'unknown' is an empty list, so nothing is claimed. Scores are cosines, not probabilities.
 */
export function labelsFromReading(reading: LabelReading): { label: string; score: number }[] {
  const round = (v: number) => Math.round(v * 1000) / 1000;
  if (reading.kind === 'unknown') return [];
  if (reading.kind === 'group') return [{ label: reading.group, score: round(reading.ranked[0]?.cosine ?? 0) }];
  return reading.ranked.slice(0, KEPT_LABELS)
    .filter((entry, i) => i === 0 || reading.best.cosine - entry.cosine < SIGLIP2_MIN_MARGIN || entry.group === reading.best.group)
    .map((entry) => ({ label: entry.id, score: round(entry.cosine) }));
}
