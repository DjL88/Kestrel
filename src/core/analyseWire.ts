/**
 * Cloud "analyse": the bytes of one request and the shape of its answer, shared by the app (src/providers/cloudAnalyse.ts)
 * and the processing service (services/processing/src/analyse.ts), so the two can never drift apart. Pure.
 *
 * What goes up is only the small preview the device already made for its own models (long edge at most 1024 px; never
 * the original, never a RAW), plus the few numbers a model needs (a box, the AF area). What comes back is results only:
 * labels with scores, boxes, a coarse outline grid, a species shortlist with relative shares, which model answered
 * (id, SHA-256, pinned source) and how long it took. The service keeps nothing and logs nothing about the photo.
 *
 * Request body:  "IFA1" | header length (u32, big-endian) | header (UTF-8 JSON) | the preview's bytes (JPEG or RGBA)
 */
import { ukSpeciesName } from './ukSpeciesNames';
import type { Suggestion } from './speciesMatch';
import type { UnitBox } from './subjectFusion';
import { isLivingKind, kindOfLabels } from './subjectKinds';

export const ANALYSE_PATH = '/v1/analyse';
export const ANALYSE_PROTOCOL = 1;
/** The largest preview the service reads: the device's own model previews are at most this on the long edge. */
export const ANALYSE_MAX_EDGE = 1024;
/** A JSON header with a box and a few labels is well under 1 KB. */
export const ANALYSE_MAX_HEADER_BYTES = 16 * 1024;
/** The largest preview body: an uncompressed RGBA picture at the largest size. */
export const ANALYSE_MAX_IMAGE_BYTES = ANALYSE_MAX_EDGE * ANALYSE_MAX_EDGE * 4;

/** The jobs the service can do, one per device pipeline stage that runs a model. */
export type AnalyseTask = 'labels' | 'boxes' | 'outline' | 'species';
export const ANALYSE_TASKS: readonly AnalyseTask[] = ['labels', 'boxes', 'outline', 'species'];

export interface AnalyseImage { format: 'jpeg' | 'rgba'; width: number; height: number }

export interface AnalyseRequestHeader {
  protocol: number;
  tasks: AnalyseTask[];
  image: AnalyseImage;
  /** outline and species: the fused subject box, as fractions of the upright preview. */
  box?: UnitBox | null;
  /** outline: the camera's AF area (or, for an AF-point-only box, the box itself), as fractions. */
  afBox?: UnitBox | null;
  /** outline: the subject finder's score for the box (0: an AF point only). */
  score?: number;
  /**
   * species: what the device already knows about the subject, so a species model never runs on an aircraft or a
   * landscape. The service decides from its own labels when it ran them in the same request.
   */
  subjectLabels?: { label: string; score: number }[] | null;
  detectorLabel?: string | null;
  /** species: the region ids the person's names are limited to (src/core/speciesRegions.ts). */
  regions?: string[];
}

export interface AnalyseModelFact {
  /** The pack id (src/core/optionalModels.ts). */
  id: string;
  /** SHA-256 of every file the model read, by role. */
  sha256: Record<string, string>;
  /** Where the files came from (pinned revision). */
  version: string;
  /** 'ran': it answered; 'unavailable': this service has no checked copy; 'skipped': not asked for this photo (species on a non-living subject); 'failed': it could not run. */
  state: 'ran' | 'unavailable' | 'skipped' | 'failed';
  /** Load time, the first time this process loaded it (0 afterwards). */
  loadMs?: number;
  runMs?: number;
}

export interface AnalyseSpecies {
  /** The top name only when it clearly stands out (the device's own rule, src/v3/engine/pipeline.ts speciesAnswerFrom); else 'unknown'. */
  answer: { common: string; scientific: string; share: number } | 'unknown';
  /** The five highest relative shares among the configured names. Not calibrated probabilities. */
  shortlist: { common: string; scientific: string; share: number }[];
}

export interface AnalyseAnswer {
  protocol: number;
  keptCopy: false;
  results: {
    labels?: { label: string; score: number }[] | null;
    boxes?: { label: string; score: number; box: UnitBox }[] | null;
    outline?: { width: number; height: number; data: number[]; confidence?: 'high' | 'medium' | 'low' } | null;
    species?: AnalyseSpecies | null;
  };
  models: Partial<Record<AnalyseTask, AnalyseModelFact>>;
  /** decodeMs: reading the preview; totalMs: from taking a slot to the answer; queuedMs: waiting for a slot first. */
  timings: { decodeMs: number; totalMs: number; queuedMs?: number };
}

/** GET /v1/analyse: what this service can analyse (no photo, no person). */
export interface AnalyseAbout {
  protocol: number;
  concurrency: number;
  models: { task: AnalyseTask; id: string; available: boolean; version: string; msPerPhoto: number | null }[];
}

const MAGIC = [0x49, 0x46, 0x41, 0x31]; // "IFA1"

export function encodeAnalyseRequest(header: Omit<AnalyseRequestHeader, 'protocol'>, image: Uint8Array): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify({ ...header, protocol: ANALYSE_PROTOCOL }));
  if (json.byteLength > ANALYSE_MAX_HEADER_BYTES) throw new Error('The analysis request is too large.');
  const out = new Uint8Array(8 + json.byteLength + image.byteLength);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, json.byteLength, false);
  out.set(json, 8);
  out.set(image, 8 + json.byteLength);
  return out;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

function checkBox(value: unknown): UnitBox | null {
  if (value === null || value === undefined) return null;
  const b = value as Record<string, unknown>;
  if (![b.x, b.y, b.w, b.h].every(finite)) throw new Error('The subject box is not readable.');
  const box = { x: b.x as number, y: b.y as number, w: b.w as number, h: b.h as number };
  if (box.w <= 0 || box.h <= 0 || box.x < -0.01 || box.y < -0.01 || box.x + box.w > 1.01 || box.y + box.h > 1.01) throw new Error('The subject box is outside the picture.');
  return box;
}

/** Splits a request into its checked header and the preview's bytes (a view). Throws a plain message for anything malformed. */
export function decodeAnalyseRequest(body: Uint8Array): { header: AnalyseRequestHeader; image: Uint8Array } {
  if (body.byteLength < 8 || MAGIC.some((b, i) => body[i] !== b)) throw new Error('Not an InFlight analysis request.');
  const length = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(4, false);
  if (length < 2 || length > ANALYSE_MAX_HEADER_BYTES || 8 + length > body.byteLength) throw new Error('The request header is damaged.');
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(8, 8 + length))) as Record<string, unknown>; } catch { throw new Error('The request header is damaged.'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('The request header is damaged.');
  if (raw.protocol !== ANALYSE_PROTOCOL) throw new Error('This version of the app and the service do not match.');
  const tasks = Array.isArray(raw.tasks) ? [...new Set(raw.tasks)] : [];
  if (!tasks.length || !tasks.every((t) => ANALYSE_TASKS.includes(t as AnalyseTask))) throw new Error('Say what to analyse.');
  const img = raw.image as Record<string, unknown> | undefined;
  const width = Number(img?.width), height = Number(img?.height);
  if (!img || (img.format !== 'jpeg' && img.format !== 'rgba') || !Number.isInteger(width) || !Number.isInteger(height) || width < 8 || height < 8) {
    throw new Error('The preview is not readable.');
  }
  if (Math.max(width, height) > ANALYSE_MAX_EDGE) throw new Error('Send the small preview (at most 1024 pixels on the long edge), not the photo.');
  const image = body.subarray(8 + length);
  if (!image.byteLength || image.byteLength > ANALYSE_MAX_IMAGE_BYTES) throw new Error('The preview is not readable.');
  if (img.format === 'rgba' && image.byteLength !== width * height * 4) throw new Error('The preview is not readable.');
  const box = checkBox(raw.box);
  if ((tasks.includes('outline') || tasks.includes('species')) && !box) throw new Error('Say where the subject is.');
  const labels = Array.isArray(raw.subjectLabels)
    ? raw.subjectLabels.slice(0, 32).filter((l): l is { label: string; score: number } => !!l && typeof (l as { label?: unknown }).label === 'string' && finite((l as { score?: unknown }).score))
      .map((l) => ({ label: l.label.slice(0, 64), score: l.score }))
    : null;
  const regions = Array.isArray(raw.regions) ? raw.regions.filter((r): r is string => typeof r === 'string' && /^[a-z0-9-]{1,32}$/i.test(r)).slice(0, 64) : undefined;
  const header: AnalyseRequestHeader = {
    protocol: ANALYSE_PROTOCOL, tasks: tasks as AnalyseTask[], image: { format: img.format, width, height },
    box, afBox: checkBox(raw.afBox), score: finite(raw.score) ? Math.min(1, Math.max(0, raw.score)) : undefined,
    subjectLabels: labels, detectorLabel: typeof raw.detectorLabel === 'string' ? raw.detectorLabel.slice(0, 64) : null,
    ...(regions ? { regions } : {}),
  };
  return { header, image };
}

/** Detector (COCO) labels that are animals: a species name can belong to these. */
export const LIVING_DETECTOR_LABELS: ReadonlySet<string> = new Set(['bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe']);

/**
 * Does what was found say a living subject (so a species model is worth running)? The subject labels decide when they
 * name a kind we know; with no known label, the detector's own label decides. Neither: no.
 */
export function livingSubjectFrom(labels: readonly { label: string; score?: number }[] | null | undefined, detectorLabel: string | null | undefined): boolean {
  const kind = kindOfLabels(labels);
  if (kind) return isLivingKind(kind);
  const label = detectorLabel?.toLowerCase() ?? null;
  return !!label && LIVING_DETECTOR_LABELS.has(label);
}

/** A species is named only when the model's top share clears this bar and leads the runner-up clearly. */
export const SPECIES_MIN_SHARE = 0.6;
export const SPECIES_MIN_LEAD = 2;

/**
 * A ranking (relative shares among the configured names, not calibrated probabilities) to an answer: the top name only
 * when it clearly stands out, else 'unknown'. Never a forced name. The device and the service both use this.
 */
export function speciesAnswerFrom(ranked: readonly Pick<Suggestion, 'label' | 'probability'>[]): { common: string; scientific: string; share: number } | 'unknown' {
  const [top, next] = ranked;
  if (!top || !(top.probability >= SPECIES_MIN_SHARE)) return 'unknown';
  if (next && top.probability < next.probability * SPECIES_MIN_LEAD) return 'unknown';
  const scientific = top.label.scientific?.trim();
  const listed = top.label.common?.trim();
  // The name used in Britain where the list's own differs ("Common lizard", not "Viviparous Lizard"): core/ukSpeciesNames.ts.
  const common = scientific && listed ? ukSpeciesName(scientific, listed) : listed;
  return common && scientific ? { common, scientific, share: top.probability } : 'unknown';
}

/** The service's species answer: the device's rule, plus the five highest relative shares. */
export function speciesShortlistFrom(ranked: readonly Pick<Suggestion, 'label' | 'probability'>[]): AnalyseSpecies {
  return {
    answer: speciesAnswerFrom(ranked),
    shortlist: ranked.slice(0, 5).map((r) => ({ common: r.label.common?.trim() ?? '', scientific: r.label.scientific?.trim() ?? '', share: r.probability })),
  };
}

// ---- Should this stage go to the cloud? -------------------------------------------------------------------------------

/** Device time per photo when nothing is measured yet: Chromium (onnxruntime-web) figures from #2081, cautious. */
export const DEFAULT_DEVICE_MS: Readonly<Record<AnalyseTask, number>> = { labels: 1000, boxes: 1700, outline: 14000, species: 4000 };
/**
 * Service time per photo when it has not said yet: native onnxruntime-node on a 512 px preview, 4 CPUs (measured for
 * this route: labels 46-75 ms, boxes 171-230 ms, outline 1.95-2.5 s; species 1.1 s from #2058), about 3x for margin.
 * The service's own measured figure replaces these after its first photo.
 */
export const DEFAULT_SERVICE_MS: Readonly<Record<AnalyseTask, number>> = { labels: 250, boxes: 600, outline: 3800, species: 1500 };
/** The round trip before any byte of the answer, when nothing has been measured. */
export const DEFAULT_ROUND_TRIP_MS = 150;
/** The same 25% rule as cloud saves (processingTarget.ts CLOUD_MARGIN): the cloud's time at most this share of the device's. */
export const ANALYSE_CLOUD_MARGIN = 0.75;

export interface AnalyseEstimateInput {
  task: AnalyseTask;
  /** Measured device time for this task (ms per photo), or null. */
  deviceMs: number | null;
  /** The service's own figure (ms per photo), or null. */
  serviceMs: number | null;
  /** Preview bytes sent. */
  bytes: number;
  /** Upload speed in bytes per second (measured), or null. */
  uplinkBytesPerSecond: number | null;
  roundTripMs?: number | null;
}

export interface AnalyseEstimate { place: 'cloud' | 'device'; deviceMs: number; cloudMs: number }

/** Cloud only when its whole time (send, wait, answer) is clearly under the device's. Unknown upload speed: a cautious 1 MB/s. */
export function analyseEstimate(input: AnalyseEstimateInput): AnalyseEstimate {
  const deviceMs = input.deviceMs && input.deviceMs > 0 ? input.deviceMs : DEFAULT_DEVICE_MS[input.task];
  const serviceMs = input.serviceMs && input.serviceMs > 0 ? input.serviceMs : DEFAULT_SERVICE_MS[input.task];
  const uplink = input.uplinkBytesPerSecond && input.uplinkBytesPerSecond > 0 ? input.uplinkBytesPerSecond : 1_000_000;
  const cloudMs = Math.round(serviceMs + (input.roundTripMs ?? DEFAULT_ROUND_TRIP_MS) + (input.bytes / uplink) * 1000);
  return { place: cloudMs <= deviceMs * ANALYSE_CLOUD_MARGIN ? 'cloud' : 'device', deviceMs: Math.round(deviceMs), cloudMs };
}
