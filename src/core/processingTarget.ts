/**
 * Where a heavy InFlight Job runs: "On this device" (always the default) or "In the cloud" (only when the person has
 * switched cloud processing on in Settings AND confirms this one job). Pure: no network, no storage, no DOM.
 *
 * What this module decides, so every caller words it the same way:
 * - which of the person's chosen files a cloud job may send (only those, never more; RAW files only for now, because the
 *   processing service develops RAW sensor data with InFlight's own decoder and nothing else);
 * - a size, time and cost estimate in plain words, always labelled as an estimate;
 * - the consent text shown before the job, and a per-job consent that names the exact files, so a "yes" can never cover
 *   a different or larger job;
 * - the receipt shown in the Jobs bar afterwards ("Ran in the cloud: 24 files sent, 24 returned, ...").
 *
 * Providers: `src/providers/processingRunner.ts` (device and cloud runners), `src/providers/processingSettings.ts`
 * (the Settings switch and endpoint). Service: `services/processing/`.
 */
import { formatBytes } from './cloudPlan';
import { DEFAULT_UPLINK_BYTES_PER_SECOND } from './cloudRecipe';

// ---------------------------------------------------------------- kinds and places

/**
 * - `develop`: a full-size 16-bit TIFF developed from the RAW sensor data with the photo's current recipe (including its
 *   region-aware denoise, which in V3 is part of the recipe).
 * - `export`: finished files (JPEG or 16-bit TIFF) at the size the person chose, for many photos at once.
 */
export type ProcessingJobKind = 'develop' | 'export';
export const PROCESSING_JOB_KINDS: readonly ProcessingJobKind[] = ['develop', 'export'];

export type ProcessingPlace = 'device' | 'cloud';

export type ProcessingFormat = 'jpeg' | 'tiff16';

export interface ProcessingOutput {
  format: ProcessingFormat;
  /** Long edge in pixels, or null for full size. */
  longEdge: number | null;
  /** JPEG quality 0.5..1 (ignored for TIFF). */
  quality: number;
  /**
   * Sharpen for a screen after making it smaller, as the device does for its screen formats (src/v3/engine/formats.ts
   * `sharpen`, src/core/outputSharpen.ts). Only with a longEdge smaller than the picture. Absent = no.
   */
  sharpen?: boolean;
}

/** A `develop` job always makes a full-size 16-bit TIFF. */
export const DEVELOP_OUTPUT: ProcessingOutput = { format: 'tiff16', longEdge: null, quality: 1 };

/** The output a job makes, checked and clamped; anything odd becomes the safe default rather than a guess. */
export function normaliseOutput(kind: ProcessingJobKind, output: Partial<ProcessingOutput> | undefined): ProcessingOutput {
  if (kind === 'develop') return { ...DEVELOP_OUTPUT };
  const format: ProcessingFormat = output?.format === 'tiff16' ? 'tiff16' : 'jpeg';
  const edge = output?.longEdge;
  const longEdge = typeof edge === 'number' && Number.isFinite(edge) && edge >= 16 ? Math.min(65_535, Math.round(edge)) : null;
  const q = output?.quality;
  const quality = typeof q === 'number' && Number.isFinite(q) ? Math.min(1, Math.max(0.5, q)) : 0.92;
  return { format, longEdge, quality, ...(output?.sharpen === true && longEdge !== null ? { sharpen: true } : {}) };
}

// ---------------------------------------------------------------- settings

/** The Settings switch. Off, with no endpoint, until the person changes it. */
export interface ProcessingSettings {
  cloudEnabled: boolean;
  /** The processing service's address (https, or http on this computer for testing). Never holds a credential. */
  endpoint: string | null;
}

export const DEFAULT_PROCESSING_SETTINGS: ProcessingSettings = { cloudEnabled: false, endpoint: null };

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A service on this computer: nothing crosses a network, so sending is as fast as the disk. */
export function isLoopbackEndpoint(endpoint: string | null | undefined): boolean {
  if (!endpoint) return false;
  try { return LOOPBACK.has(new URL(endpoint).hostname); } catch { return false; }
}

/**
 * A processing service address the app may talk to, without a trailing slash, or null. https only, except plain http
 * to this computer (for running the service locally). No user name, password, query or fragment: a credential must
 * never ride in the address.
 */
export function parseProcessingEndpoint(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return null;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.username || url.password || url.search || url.hash) return null;
  const local = LOOPBACK.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** Stored settings read back. Damaged values fall back to "off": cloud is never switched on by a parse. */
export function parseProcessingSettings(value: unknown): ProcessingSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_PROCESSING_SETTINGS };
  const v = value as Record<string, unknown>;
  const endpoint = parseProcessingEndpoint(v.endpoint);
  return { cloudEnabled: v.cloudEnabled === true && endpoint !== null, endpoint };
}

// ---------------------------------------------------------------- what the service says about itself

/** The processing service's `GET /v1/about` answer (see `services/processing/`). */
export interface ProcessingServiceAbout {
  service: 'inflight-processing';
  protocol: number;
  kinds: ProcessingJobKind[];
  /** The largest original it accepts, in bytes. */
  maxInputBytes: number;
  /** The service's own statement that it keeps no copy after answering. Shown as its statement, never as proof. */
  keepsCopies: boolean;
  /** Files it works on at the same time (bounded by its CPUs and memory), per instance. 1 when it does not say. */
  concurrency: number;
  /**
   * How many instances of it the platform may run (Cloud Run scales out per request), so the app may have
   * `concurrency` x `instances` photos in flight in all (`serviceLanes`). Absent: 1.
   */
  instances?: number;
  /** It takes cloud-run tickets from the control plane (src/core/runTicket.ts) in place of a shared token. */
  tickets?: boolean;
  /**
   * The largest single request body it takes in one POST. Larger originals go in two steps (`uploads`): a signed upload
   * address first, then the job. Cloud Run's HTTP/1 limit is 32 MiB, so a deployed service says about that.
   */
  directMaxBytes: number;
  /** It accepts two-step uploads (POST /v1/uploads, PUT to the signed address, POST /v1/jobs). */
  uploads: boolean;
  /** Its own estimate of milliseconds per megapixel for one file (develop + edit + encode), for the break-even check. */
  msPerMegapixel: number | null;
  /** Pipeline stages it offers beyond the Job kinds (`develop-half`, `analyse`, ...); absent on older services. */
  stages?: PipelineStage[];
  /** For `analyse`: the model ids it can run (licence-cleared on the service). */
  models?: string[];
  /** Its own measured speed for a pipeline stage (ms per sensor megapixel), when it has done some. */
  stageMsPerMegapixel?: Partial<Record<PipelineStage, number>>;
}

/** 2: framing in the request header, two-step uploads and results by signed address. */
export const PROCESSING_PROTOCOL = 2;

export function parseServiceAbout(value: unknown): ProcessingServiceAbout | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.service !== 'inflight-processing' || v.protocol !== PROCESSING_PROTOCOL) return null;
  if (!Array.isArray(v.kinds) || typeof v.keepsCopies !== 'boolean') return null;
  if (typeof v.maxInputBytes !== 'number' || !Number.isSafeInteger(v.maxInputBytes) || v.maxInputBytes < 1) return null;
  const kinds = PROCESSING_JOB_KINDS.filter((kind) => (v.kinds as unknown[]).includes(kind));
  const whole = (n: unknown, low: number, high: number) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= low && n <= high ? n : null);
  const concurrency = whole(v.concurrency, 1, 256) ?? 1;
  const directMaxBytes = Math.min(v.maxInputBytes, whole(v.directMaxBytes, 1, Number.MAX_SAFE_INTEGER) ?? v.maxInputBytes);
  const ms = typeof v.msPerMegapixel === 'number' && Number.isFinite(v.msPerMegapixel) && v.msPerMegapixel > 0 && v.msPerMegapixel < 600_000 ? v.msPerMegapixel : null;
  return {
    service: 'inflight-processing', protocol: PROCESSING_PROTOCOL, kinds, maxInputBytes: v.maxInputBytes, keepsCopies: v.keepsCopies,
    concurrency, directMaxBytes, uploads: v.uploads === true, msPerMegapixel: ms,
    ...(Array.isArray(v.stages) ? { stages: PIPELINE_STAGES.filter((stage) => (v.stages as unknown[]).includes(stage)) } : {}),
    ...(v.stageMsPerMegapixel && typeof v.stageMsPerMegapixel === 'object' ? { stageMsPerMegapixel: Object.fromEntries(PIPELINE_STAGES
      .map((stage) => [stage, (v.stageMsPerMegapixel as Record<string, unknown>)[stage]] as const)
      .filter((e): e is readonly [PipelineStage, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] > 0 && e[1] < 600_000)) } : {}),
    ...(whole(v.instances, 2, 100) !== null ? { instances: whole(v.instances, 2, 100)! } : {}),
    ...(v.tickets === true ? { tickets: true } : {}),
    ...(Array.isArray(v.models) ? { models: (v.models as unknown[]).filter((m): m is string => typeof m === 'string' && /^[\w.:-]{1,80}$/.test(m)).slice(0, 32) } : {}),
  };
}

/** Photos the service can work on at once across all its instances (at most 256). */
export function serviceLanes(service: Pick<ProcessingServiceAbout, 'concurrency' | 'instances'>): number {
  return Math.max(1, Math.min(256, service.concurrency * Math.max(1, service.instances ?? 1)));
}

// ---------------------------------------------------------------- break-even: is the cloud actually faster?

/** Cautious device speed for a full-size RAW export when nothing has been measured: one WebAssembly thread, ~1.3 s/MP. */
export const DEFAULT_DEVICE_MS_PER_MEGAPIXEL = 1300;
/** Cautious service speed when it does not say. */
export const DEFAULT_SERVICE_MS_PER_MEGAPIXEL = 600;
/**
 * The 25% rule (owner, 30 Nov 2026): a job is sent only when the cloud's estimated time, sending and receiving included,
 * is at most this share of the device's, so the cloud must save at least a quarter of the time. Estimates are rough and
 * the cloud adds a dependency on the connection, so a small win is not worth sending photos away for.
 */
export const CLOUD_MARGIN = 0.75;
/** Megapixels assumed for a RAW whose size is not known yet (a 24 MP camera). */
const DEFAULT_MEGAPIXELS = 24;

/**
 * The pipeline stages a break-even can be asked about. Only `export` has measured defaults (24 MP RAW, 30 Nov 2026); a
 * stage without them needs measured rates from the caller, else the answer is "not faster" (unknown stays unknown).
 */
export type ProcessingStage = 'import' | 'cull' | 'develop' | 'models' | 'export';

export const STAGE_DEFAULTS: Partial<Record<ProcessingStage, { deviceMsPerMegapixel: number; serviceMsPerMegapixel: number }>> = {
  export: { deviceMsPerMegapixel: DEFAULT_DEVICE_MS_PER_MEGAPIXEL, serviceMsPerMegapixel: DEFAULT_SERVICE_MS_PER_MEGAPIXEL },
};

export interface BreakEvenInput {
  /** Which stage is being routed; default `export`. */
  stage?: ProcessingStage;
  files: readonly ProcessingFile[];
  output: ProcessingOutput;
  service: Pick<ProcessingServiceAbout, 'concurrency' | 'msPerMegapixel' | 'instances'>;
  /** Bytes per second up and down; unknown speeds use the cautious 10 Mbit/s up and 4x that down. */
  uplinkBytesPerSecond?: number;
  downlinkBytesPerSecond?: number;
  /** Measured on this device, when known. */
  deviceMsPerMegapixel?: number | null;
}

export interface BreakEven {
  deviceMs: number;
  cloudMs: number;
  /** Cloud only when it is estimated at least CLOUD_MARGIN faster. */
  cloudFaster: boolean;
  /** "On this device about 4 minutes; in the cloud about 1 minute (estimates)." */
  words: string;
}

const megapixels = (file: ProcessingFile) => (file.pixels && file.pixels.width > 0 && file.pixels.height > 0 ? (file.pixels.width * file.pixels.height) / 1e6 : DEFAULT_MEGAPIXELS);
const speed = (value: number | undefined, fallback: number) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback);

/**
 * Whether sending these files is estimated to finish sooner than doing them here. The service works on `concurrency`
 * files at once; this device does one at a time. Sending and receiving are counted in full (they share one connection).
 */
export function breakEven(input: BreakEvenInput): BreakEven {
  const up = speed(input.uplinkBytesPerSecond, DEFAULT_UPLINK_BYTES_PER_SECOND);
  const down = speed(input.downlinkBytesPerSecond, up * 4);
  const defaults = STAGE_DEFAULTS[input.stage ?? 'export'];
  const measuredDevice = speed(input.deviceMsPerMegapixel ?? undefined, NaN);
  const measuredService = speed(input.service.msPerMegapixel ?? undefined, NaN);
  if (!defaults && !(Number.isFinite(measuredDevice) && Number.isFinite(measuredService))) {
    return { deviceMs: 0, cloudMs: 0, cloudFaster: false, words: 'Not measured for this step yet, so it runs on this device.' };
  }
  const deviceRate = Number.isFinite(measuredDevice) ? measuredDevice : defaults!.deviceMsPerMegapixel;
  const serviceRate = Number.isFinite(measuredService) ? measuredService : defaults!.serviceMsPerMegapixel;
  const lanes = Math.max(1, Math.min(serviceLanes(input.service), input.files.length));
  let deviceMs = 0, serviceMs = 0, sendBytes = 0, backBytes = 0;
  for (const file of input.files) {
    const mp = megapixels(file);
    deviceMs += mp * deviceRate;
    serviceMs += mp * serviceRate;
    sendBytes += Math.max(0, file.size);
    backBytes += returnBytes(file, input.output) ?? mp * 1e6 * bytesPerPixel(input.output);
  }
  const cloudMs = (sendBytes / up) * 1000 + serviceMs / lanes + (backBytes / down) * 1000;
  const cloudFaster = input.files.length > 0 && cloudMs <= deviceMs * CLOUD_MARGIN;
  return {
    deviceMs: Math.round(deviceMs), cloudMs: Math.round(cloudMs), cloudFaster,
    words: `On this device ${durationInWords(deviceMs)}; in the cloud ${durationInWords(cloudMs)}, including sending and receiving (estimates).`,
  };
}

// ---------------------------------------------------------------- planning a job

/** One file the person chose for this job. The name is shown on the device only; it is never sent. */
export interface ProcessingFile {
  id: string;
  name: string;
  /** Bytes of the original. */
  size: number;
  /** A RAW original (the only kind the processing service reads today). */
  isRaw: boolean;
  /** Pixels of the developed picture, when known (for the return-size estimate). */
  pixels?: { width: number; height: number } | null;
}

export interface ProcessingPlanRequest {
  kind: ProcessingJobKind;
  /** Exactly the files the person chose. Nothing else is ever added. */
  files: readonly ProcessingFile[];
  output?: Partial<ProcessingOutput>;
  place: ProcessingPlace;
  settings: ProcessingSettings;
  /** The service's own answer, when it has been asked. Without it a cloud plan can be shown but not run. */
  service?: ProcessingServiceAbout | null;
  /** Measured upload speed; unknown speeds use a cautious 10 Mbit/s. */
  uplinkBytesPerSecond?: number;
}

export interface ProcessingEstimate {
  /** "About 1.2 GB would be sent: 24 RAW files." */
  send: string;
  /** "About 650 MB would come back as 24 new files." */
  back: string;
  /** "Sending takes about 16 minutes at 10 Mbit/s (an estimate; your connection decides)." */
  time: string;
  /** What it costs. No charging exists yet, and this says so. */
  cost: string;
}

export interface ProcessingPlan {
  kind: ProcessingJobKind;
  place: ProcessingPlace;
  output: ProcessingOutput;
  /** For a cloud job: the files that would be sent. For a device job: every chosen file. */
  run: ProcessingFile[];
  /** Chosen files a cloud job cannot take, with the reason in plain words. They are not sent. */
  staysOnDevice: { file: ProcessingFile; reason: string }[];
  bytesToSend: number;
  estimate: ProcessingEstimate | null;
  /** The words shown before a cloud job; null for a device job. */
  consentText: string | null;
  /** Why this plan cannot run now, in plain words; null when it can. */
  blocked: string | null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A size for people: "under 1 MB", "350 MB", "1.2 GB". */
export function sizeInWords(bytes: number): string {
  return bytes > 0 && bytes < 1_000_000 ? 'under 1 MB' : formatBytes(bytes);
}

/** "About 350 MB", or "Under 1 MB" for small sizes. */
const aboutSize = (bytes: number) => (bytes > 0 && bytes < 1_000_000 ? 'Under 1 MB' : `About ${formatBytes(bytes)}`);

function durationInWords(ms: number): string {
  const minutes = ms / 60_000;
  if (minutes < 1) return 'under a minute';
  if (minutes < 90) return `about ${plural(Math.round(minutes), 'minute')}`;
  return `about ${plural(Math.round(minutes / 60), 'hour')}`;
}

/** Rough bytes per pixel of each output, for the return-size estimate only. */
function bytesPerPixel(output: ProcessingOutput): number {
  return output.format === 'tiff16' ? 6 : 0.3 + 0.4 * (output.quality - 0.5);
}

function returnBytes(file: ProcessingFile, output: ProcessingOutput): number | null {
  if (!file.pixels || !(file.pixels.width > 0) || !(file.pixels.height > 0)) return null;
  let { width, height } = file.pixels;
  if (output.longEdge && Math.max(width, height) > output.longEdge) {
    const scale = output.longEdge / Math.max(width, height);
    width = Math.round(width * scale); height = Math.round(height * scale);
  }
  return Math.round(width * height * bytesPerPixel(output));
}

export function planProcessingJob(request: ProcessingPlanRequest): ProcessingPlan {
  const output = normaliseOutput(request.kind, request.output);
  const unique = [...new Map(request.files.map((file) => [file.id, file])).values()];
  if (request.place === 'device') {
    return { kind: request.kind, place: 'device', output, run: unique, staysOnDevice: [], bytesToSend: 0, estimate: null, consentText: null, blocked: unique.length ? null : 'Choose at least one photo.' };
  }
  const service = request.service ?? null;
  const run: ProcessingFile[] = [];
  const staysOnDevice: ProcessingPlan['staysOnDevice'] = [];
  for (const file of unique) {
    if (!file.isRaw) staysOnDevice.push({ file, reason: 'The cloud service develops RAW files only for now.' });
    else if (!Number.isSafeInteger(file.size) || file.size <= 0) staysOnDevice.push({ file, reason: 'This file could not be read.' });
    else if (service && file.size > service.maxInputBytes) staysOnDevice.push({ file, reason: `Larger than the service accepts (${sizeInWords(service.maxInputBytes)}).` });
    else run.push(file);
  }
  const bytesToSend = run.reduce((sum, file) => sum + file.size, 0);
  const estimate = run.length ? estimateCloudJob(run, output, bytesToSend, request.uplinkBytesPerSecond) : null;
  const blocked = !request.settings.cloudEnabled ? 'Cloud processing is off. You can switch it on in Settings.'
    : !request.settings.endpoint ? 'No cloud processing service is set in Settings.'
    : !service ? 'The cloud processing service has not answered yet.'
    : !service.kinds.includes(request.kind) ? 'The cloud processing service cannot do this kind of job.'
    : !run.length ? (unique.length ? 'None of the chosen photos can go to the cloud service.' : 'Choose at least one photo.')
    : null;
  const consentText = run.length ? cloudConsentText(request.kind, run.length, bytesToSend, staysOnDevice.length) : null;
  return { kind: request.kind, place: 'cloud', output, run, staysOnDevice, bytesToSend, estimate, consentText, blocked };
}

function estimateCloudJob(files: ProcessingFile[], output: ProcessingOutput, bytes: number, uplink?: number): ProcessingEstimate {
  const speed = typeof uplink === 'number' && Number.isFinite(uplink) && uplink > 0 ? uplink : DEFAULT_UPLINK_BYTES_PER_SECOND;
  const mbit = Math.round((speed * 8) / 1_000_000);
  const backs = files.map((file) => returnBytes(file, output));
  const known = backs.every((b): b is number => b !== null);
  const what = output.format === 'tiff16' ? '16-bit TIFF' : 'JPEG';
  return {
    send: `${aboutSize(bytes)} would be sent: ${plural(files.length, 'RAW file')}.`,
    back: known
      ? `${aboutSize(backs.reduce<number>((sum, b) => sum + (b ?? 0), 0))} would come back as ${plural(files.length, `new ${what} file`)}.`
      : `${plural(files.length, `new ${what} file`)} would come back; their size is not known until they are made.`,
    time: `Sending takes ${durationInWords((bytes / speed) * 1000)} at ${mbit} Mbit/s (an estimate; your connection decides).`,
    cost: 'InFlight does not charge for cloud processing yet. Nothing is billed for this job.',
  };
}

export const PROCESSING_CONSENT_VERSION = 1;

/** The words shown before a cloud job, one short point each (the confirmation shows them as a list). */
export function cloudConsentPoints(kind: ProcessingJobKind, files: number, bytes: number, stayingBehind = 0): string[] {
  const job = kind === 'develop' ? 'develop full-size 16-bit copies of' : 'export';
  const parts = [
    `Send ${plural(files, 'original RAW file')} (${sizeInWords(bytes)}) to the InFlight processing service to ${job} them?`,
    'Only the photos you chose are sent, with their edit settings. File names and your other photos stay on this device.',
    'Your originals are never changed. The results come back as new files.',
    'Nothing is stored in the cloud: each file is held only while its job runs and deleted when the job ends (anything left over is removed within a day at the latest), never listed, browsed or kept as a library. That is the service\'s statement; InFlight cannot check it for itself.',
  ];
  if (stayingBehind) parts.push(`${plural(stayingBehind, 'chosen photo')} cannot go to the cloud and will not be sent.`);
  return parts;
}

/** The words shown before a cloud job. Plain, specific, and nothing promised that the app cannot check. */
export function cloudConsentText(kind: ProcessingJobKind, files: number, bytes: number, stayingBehind = 0): string {
  return cloudConsentPoints(kind, files, bytes, stayingBehind).join(' ');
}

// ---------------------------------------------------------------- per-job consent

/** The person's "Send" for one cloud job. It covers exactly these files and this kind, and nothing else. */
export interface CloudJobConsent {
  version: number;
  kind: ProcessingJobKind;
  /** Sorted ids of the files the person saw in the consent text. */
  fileIds: string[];
  bytes: number;
  atMs: number;
}

/** Records the person's confirmation of a runnable cloud plan. Throws for a plan that is blocked or not a cloud plan. */
export function confirmCloudJob(plan: ProcessingPlan, nowMs: number): CloudJobConsent {
  if (plan.place !== 'cloud' || plan.blocked || !plan.run.length) throw new Error('Only a runnable cloud job can be confirmed.');
  return { version: PROCESSING_CONSENT_VERSION, kind: plan.kind, fileIds: plan.run.map((file) => file.id).sort(), bytes: plan.bytesToSend, atMs: nowMs };
}

/** Whether a consent covers this plan exactly: same kind, same files, same bytes, current wording. */
export function consentCoversPlan(consent: CloudJobConsent | null | undefined, plan: ProcessingPlan): boolean {
  if (!consent || consent.version !== PROCESSING_CONSENT_VERSION || consent.kind !== plan.kind || plan.place !== 'cloud') return false;
  const ids = plan.run.map((file) => file.id).sort();
  return consent.bytes === plan.bytesToSend && ids.length === consent.fileIds.length && ids.every((id, i) => id === consent.fileIds[i]);
}

// ---------------------------------------------------------------- the receipt

export interface ProcessingReceipt {
  place: ProcessingPlace;
  kind: ProcessingJobKind;
  /** Files sent to the service (cloud) or processed here (device). */
  sent: number;
  /** New files made and saved. */
  returned: number;
  /** Files that did not come back, with a plain reason each. */
  failed: { id: string; reason: string }[];
  /** Cloud: answers in which the service stated it kept no copy. */
  copiesDeletedConfirmed: number;
  /** Chosen files that were not part of this cloud job. */
  notSent: number;
  /** True when the person stopped the job. */
  cancelled: boolean;
  /** Cloud: files the service could not do that were then made on this device instead (counted in `returned`). */
  fellBack?: number;
}

/** One line for the Jobs bar. Never says more than the counts show. */
export function receiptText(receipt: ProcessingReceipt): string {
  const made = receipt.kind === 'develop' ? 'developed' : 'exported';
  if (receipt.place === 'device') {
    const parts = [`Ran on this device: ${plural(receipt.returned, 'file')} ${made}`];
    if (receipt.failed.length) parts.push(`${receipt.failed.length} failed`);
    parts.push('nothing sent', 'originals untouched');
    return `${parts.join(', ')}${receipt.cancelled ? '. Stopped before the end.' : '.'}`;
  }
  const back = receipt.fellBack ?? 0;
  const parts = [`Ran in the cloud: ${plural(receipt.sent, 'file')} sent, ${receipt.returned - back} returned`];
  if (back) parts.push(`${back} made on this device instead`);
  if (receipt.failed.length) parts.push(`${receipt.failed.length} failed`);
  parts.push('originals untouched');
  if (receipt.sent === 0) parts.push('nothing was uploaded');
  else if (receipt.copiesDeletedConfirmed === receipt.sent) parts.push('copies deleted from the service');
  else parts.push(`the service did not confirm deleting ${plural(receipt.sent - receipt.copiesDeletedConfirmed, 'copy', 'copies')}`);
  let text = `${parts.join(', ')}.`;
  if (receipt.notSent) text += ` ${plural(receipt.notSent, 'chosen photo')} stayed on this device.`;
  if (receipt.cancelled) text += ' Stopped before the end.';
  return text;
}

// ---------------------------------------------------------------- one router for every heavy stage (hybrid pipeline)

/**
 * The heavy V3 stages, each of which may run on this device or on the processing service:
 * - `measure`: import previews and the classical measures culling uses (src/v3/engine/measureWorker.ts);
 * - `cull`: sharpness, eyes and burst scores over those measures;
 * - `develop-half`: the half-size 16-bit develop behind edit previews;
 * - `develop-full`: the full-size 16-bit develop (100% view, and a `develop` Job);
 * - `analyse`: the subject models (SigLIP 2, RF-DETR, SAM 2.1, BioCLIP 2), on a small preview;
 * - `export`: finished files (Worker C's cloud saves).
 */
export type PipelineStage = 'measure' | 'cull' | 'develop-half' | 'develop-full' | 'analyse' | 'export';
export const PIPELINE_STAGES: readonly PipelineStage[] = ['measure', 'cull', 'develop-half', 'develop-full', 'analyse', 'export'];
/**
 * Stages that always run on this device, whatever a service lists: import and culling measure a ≤512 px preview with
 * classical maths in tens of milliseconds, less than sending it would take. No switch in Settings can send them, so the
 * router answers `stage-off` for them before it looks at the connection or the service.
 */
export const DEVICE_ONLY_STAGES: ReadonlySet<PipelineStage> = new Set<PipelineStage>(['measure', 'cull']);
/** The stages that may run on the processing service (V3's cloud contract): every stage but `DEVICE_ONLY_STAGES`. */
export const CLOUD_CAPABLE_STAGES: readonly PipelineStage[] = PIPELINE_STAGES.filter((stage) => !DEVICE_ONLY_STAGES.has(stage));

/** What the connectivity provider (src/providers/connectivity.ts) knows right now. */
export interface ConnectionState {
  /** The platform says there is a network (navigator.onLine, or the desktop's own network state). */
  online: boolean;
  /** The service's last answer: `reachable` only after a recent health check or job succeeded. */
  service: 'reachable' | 'unreachable' | 'unknown';
}

/** One item a stage would process. */
export interface RouteItem {
  id: string;
  /** Bytes that would be sent for this stage (the RAW for a develop, the small preview for `analyse`). */
  bytes: number;
  /** Megapixels the stage works on (the sensor for a develop; the preview for measure/cull/analyse), when known. */
  megapixels: number | null;
  isRaw: boolean;
  /** The photo on screen, or a 100% view: only the fastest reliable path, and never waiting on the network. */
  onScreen?: boolean;
}

export interface RouteContext {
  settings: ProcessingSettings;
  /** The per-stage switches in Settings › Cloud processing (all off until the person switches one on). */
  stages: Partial<Record<PipelineStage, boolean>>;
  /** A consent the person gave that covers this item (a confirmed job, or the stage's own consent in Settings). */
  consent: boolean;
  connection: ConnectionState;
  /** The service's `/v1/about`, once it has answered. */
  service: ProcessingServiceAbout | null;
  /** Measured on this device (ms per megapixel for this stage), when known. */
  deviceMsPerMegapixel?: number | null;
  uplinkBytesPerSecond?: number | null;
  downlinkBytesPerSecond?: number | null;
  /** Items of this stage in the same batch (the service works on several at once). Default 1. */
  batch?: number;
  /** For `analyse`: the model this item needs; the service must list it in `models`. */
  model?: string | null;
  /**
   * For `analyse`: the service's own time for this model (ms per megapixel of preview), measured or from its defaults.
   * The four models differ by 40× (labels about 50 ms a photo natively, the outline about 2 s), so one figure for all
   * would send the outline to the cloud with a timeout it cannot meet.
   */
  serviceMsPerMegapixel?: number | null;
}

/** Why an item runs where it runs. Words for each are in `ROUTE_REASON_WORDS` and the V3 i18n keys. */
export type RouteReason =
  | 'off' | 'stage-off' | 'no-consent' | 'offline' | 'unreachable' | 'no-service' | 'not-offered' | 'model-not-offered'
  | 'not-raw' | 'too-large' | 'slower' | 'on-screen' | 'faster';

export interface StageRoute {
  place: ProcessingPlace;
  reason: RouteReason;
  /** Estimated milliseconds for this item here and on the service (sending and receiving included); null when not asked. */
  deviceMs: number | null;
  cloudMs: number | null;
  /** A cloud attempt is given up after this long and the item runs on this device. Null for device routes. */
  timeoutMs: number | null;
}

/** Per-stage speeds when nothing has been measured (cautious; ms per megapixel of what the stage reads). */
export const STAGE_DEVICE_MS_PER_MEGAPIXEL: Readonly<Record<PipelineStage, number>> = {
  // Classical maths on a ≤512 px preview: tens of milliseconds a photo (measureWorker.ts).
  measure: 80, cull: 80,
  // The half-size develop: about 2.6× faster than the full one in WebAssembly (#2055).
  'develop-half': Math.round(DEFAULT_DEVICE_MS_PER_MEGAPIXEL / 2.6),
  'develop-full': DEFAULT_DEVICE_MS_PER_MEGAPIXEL, export: DEFAULT_DEVICE_MS_PER_MEGAPIXEL,
  // Four models through onnxruntime-web on a ≤1024 px preview.
  analyse: 4000,
};
const STAGE_SERVICE_FACTOR: Readonly<Record<PipelineStage, number>> = {
  measure: 1 / 16, cull: 1 / 16, 'develop-half': 1 / 2.6, 'develop-full': 1, export: 1, analyse: 1,
};
const DEFAULT_SERVICE_ANALYSE_MS_PER_MEGAPIXEL = 500;
/** Bytes back per megapixel of input: half-size 16-bit RGB is a quarter of the pixels at 6 bytes; answers are small. */
const STAGE_RETURN_BYTES_PER_MEGAPIXEL: Readonly<Record<PipelineStage, number | null>> = {
  measure: 20_000, cull: 20_000, 'develop-half': 1.5e6, 'develop-full': 6e6, export: null, analyse: 50_000,
};
/** The stages that send the RAW original; the others send a small preview. */
const RAW_STAGES: ReadonlySet<PipelineStage> = new Set(['develop-half', 'develop-full', 'export']);
/** The `develop` and `export` Job kinds stand for these stages on a service that does not list stages. */
const KIND_FOR_STAGE: Partial<Record<PipelineStage, ProcessingJobKind>> = { 'develop-full': 'develop', export: 'export' };
/** The shortest a cloud attempt is given before it is abandoned (a slow first byte is not a failure). */
export const MIN_CLOUD_TIMEOUT_MS = 5_000;

/** Whether the service offers a stage: its `stages` list, or (older services) the matching Job kind. */
export function serviceOffers(service: ProcessingServiceAbout | null, stage: PipelineStage): boolean {
  if (!service) return false;
  if (service.stages?.includes(stage)) return true;
  const kind = KIND_FOR_STAGE[stage];
  return !!kind && service.kinds.includes(kind);
}

/**
 * Where one item of one stage runs. Pure. The cloud is chosen only when every one of these holds, in this order:
 * cloud processing on with an address; this stage may use the cloud at all (never `measure` or `cull`) and is switched on; a network and a service not known to be unreachable; a
 * consent that covers the item; the service offers the stage (and, for `analyse`, the model); the item can go (RAW stages
 * take RAW files within the service's size limit); and it is estimated clearly faster, sending and receiving included
 * (`breakEven`'s margin, the same rule as cloud saves). The photo on screen also needs a service that answered recently,
 * and is timed as one photo alone (latency, not throughput). Anything else runs here.
 */
export function routeStage(stage: PipelineStage, item: RouteItem, context: RouteContext): StageRoute {
  const here = (reason: RouteReason, deviceMs: number | null = null, cloudMs: number | null = null): StageRoute => ({ place: 'device', reason, deviceMs, cloudMs, timeoutMs: null });
  const { settings, service, connection } = context;
  if (!settings.cloudEnabled || !settings.endpoint) return here('off');
  if (DEVICE_ONLY_STAGES.has(stage) || context.stages[stage] !== true) return here('stage-off');
  // The connection first: a photo that could not have gone anyway says so, rather than "not confirmed".
  if (!connection.online) return here('offline');
  if (connection.service === 'unreachable') return here('unreachable');
  if (!context.consent) return here('no-consent');
  if (!service) return here('no-service');
  if (!serviceOffers(service, stage)) return here('not-offered');
  if (stage === 'analyse' && context.model && !(service.models ?? []).includes(context.model)) return here('model-not-offered');
  if (RAW_STAGES.has(stage) && !item.isRaw) return here('not-raw');
  if (!Number.isSafeInteger(item.bytes) || item.bytes <= 0 || item.bytes > service.maxInputBytes) return here('too-large');

  const local = isLoopbackEndpoint(settings.endpoint);
  const mp = item.megapixels && item.megapixels > 0 ? item.megapixels : RAW_STAGES.has(stage) ? DEFAULT_MEGAPIXELS : 0.5;
  const side = Math.round(Math.sqrt(mp * 1e6));
  const serviceRate = stage === 'analyse'
    ? (context.serviceMsPerMegapixel && context.serviceMsPerMegapixel > 0 ? context.serviceMsPerMegapixel : DEFAULT_SERVICE_ANALYSE_MS_PER_MEGAPIXEL)
    : service.stageMsPerMegapixel?.[stage] ?? (service.msPerMegapixel ?? DEFAULT_SERVICE_MS_PER_MEGAPIXEL) * STAGE_SERVICE_FACTOR[stage];
  const rateMeasured = stage === 'analyse' ? !!(context.serviceMsPerMegapixel && context.serviceMsPerMegapixel > 0)
    : service.stageMsPerMegapixel?.[stage] !== undefined || (KIND_FOR_STAGE[stage] !== undefined && service.msPerMegapixel !== null);
  const back = STAGE_RETURN_BYTES_PER_MEGAPIXEL[stage];
  // One item, or as many copies as the service would work on at once, so the estimate is per item either way.
  const lanes = item.onScreen ? 1 : Math.max(1, Math.min(serviceLanes(service), Math.floor(context.batch ?? 1)));
  const file: ProcessingFile = { id: item.id, name: '', size: item.bytes, isRaw: item.isRaw, pixels: { width: side, height: side } };
  const estimate = breakEven({
    files: Array.from({ length: lanes }, () => file),
    // The return size comes from the stage (a half-size picture, a few numbers), passed as bytes per pixel of a TIFF.
    output: back === null ? { format: 'jpeg', longEdge: null, quality: 0.92 } : { format: 'tiff16', longEdge: null, quality: 1 },
    service: { concurrency: serviceLanes(service), msPerMegapixel: serviceRate },
    uplinkBytesPerSecond: local ? LOOPBACK_BYTES_PER_SECOND : context.uplinkBytesPerSecond ?? undefined,
    downlinkBytesPerSecond: local ? LOOPBACK_BYTES_PER_SECOND : context.downlinkBytesPerSecond ?? undefined,
    deviceMsPerMegapixel: context.deviceMsPerMegapixel ?? STAGE_DEVICE_MS_PER_MEGAPIXEL[stage],
  });
  // breakEven counts the return as a full TIFF; scale it to what this stage really sends back.
  const up = local ? LOOPBACK_BYTES_PER_SECOND : speedOr(context.uplinkBytesPerSecond, DEFAULT_UPLINK_BYTES_PER_SECOND);
  const down = local ? LOOPBACK_BYTES_PER_SECOND : speedOr(context.downlinkBytesPerSecond, up * 4);
  const tiffBack = (mp * 1e6 * 6 * lanes / down) * 1000;
  const realBack = back === null ? tiffBack : (mp * back * lanes / down) * 1000;
  const cloudMs = Math.max(0, Math.round((estimate.cloudMs - (back === null ? 0 : tiffBack) + (back === null ? 0 : realBack)) / lanes));
  const deviceMs = Math.round(estimate.deviceMs / lanes);
  if (item.onScreen && connection.service !== 'reachable') return here('on-screen', deviceMs, cloudMs);
  if (!(cloudMs <= deviceMs * CLOUD_MARGIN)) return here(item.onScreen ? 'on-screen' : 'slower', deviceMs, cloudMs);
  // The photo on screen gives the cloud only as long as this device would take. Anything else gets three times what ONE
  // photo takes there (sending, the service's own time and the answer, not the per-photo share of a batch), times the
  // photos ahead of it in the service's queue; and, while the service has not measured this stage yet, never less than
  // twice what this device would take, so a cautious estimate cannot make every attempt give up.
  const oneMs = (item.bytes / up) * 1000 + mp * serviceRate + (back === null ? (mp * 1e6 * 0.4 / down) * 1000 : (mp * back / down) * 1000);
  const queued = Math.min(4, Math.max(1, Math.ceil((context.batch ?? 1) / serviceLanes(service))));
  const timeoutMs = item.onScreen
    ? Math.max(1_000, deviceMs)
    : Math.round(Math.max(MIN_CLOUD_TIMEOUT_MS, oneMs * 3 * queued, rateMeasured ? 0 : deviceMs * 2));
  return { place: 'cloud', reason: 'faster', deviceMs, cloudMs, timeoutMs };
}

const speedOr = (value: number | null | undefined, fallback: number) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback);

/** A service on this computer (500 MB/s, a cautious figure for a local disk and loopback). */
export const LOOPBACK_BYTES_PER_SECOND = 500_000_000;

// ---------------------------------------------------------------- where each stage's items ran

/** Why an item that was routed to the cloud ran here instead. */
export type FallbackReason = 'offline' | 'timeout' | 'refused' | 'error' | 'switched-off' | 'no-runs';

export interface StageTally {
  stage: PipelineStage;
  cloud: number;
  device: number;
  /** Of `device`: items routed to the cloud that ran here because it failed, by the last reason seen. */
  fellBack: number;
  /** The reason of the most recent fallback, for the receipt. */
  lastFallback: FallbackReason | null;
}

export const emptyTally = (stage: PipelineStage): StageTally => ({ stage, cloud: 0, device: 0, fellBack: 0, lastFallback: null });

export const FALLBACK_WORDS: Readonly<Record<FallbackReason, string>> = {
  offline: 'connection lost', timeout: 'the service took too long', refused: 'the service refused', error: 'the service failed', 'switched-off': 'cloud processing switched off', 'no-runs': 'no cloud runs left',
};

/** "12 in the cloud, 4 on this device — connection lost". Never claims more than the counts. */
export function tallyText(tally: StageTally): string {
  const base = `${tally.cloud} in the cloud, ${tally.device} on this device`;
  return tally.fellBack && tally.lastFallback ? `${base} — ${FALLBACK_WORDS[tally.lastFallback]}` : base;
}

// ---------------------------------------------------------------- per-batch consent for background stages

/**
 * The words shown before a background stage (edit previews, subject models) may send anything: what is sent (the RAW
 * originals or a small preview), how many, how much, and where. Plain, specific, and nothing promised that the app
 * cannot check. A "yes" covers exactly these photos at exactly this address.
 */
export function stageConsentText(stage: 'develop-half' | 'analyse', files: number, bytes: number, host: string): string {
  const what = stage === 'develop-half'
    ? `Send ${plural(files, 'original RAW file')} (${sizeInWords(bytes)}) to the InFlight processing service at ${host} to make their edit previews?`
    : `Send a small preview of ${plural(files, 'photo')} (${sizeInWords(bytes)}, never the RAW) to the InFlight processing service at ${host} for subject models?`;
  return [
    what,
    'Only these photos are sent, and only when that is estimated quicker; file names and your other photos stay on this device.',
    'Your originals are never changed.',
    'The service is built to delete each file when the job ends; it keeps no copies. InFlight cannot check that for itself.',
  ].join(' ');
}

/** The stages a person can give a standing "always" for. */
export type ConsentStage = 'develop-half' | 'analyse' | 'export';

/**
 * The words of a standing "always" for one stage at one address: what it sends, where, and how to take it back. It
 * never claims more than the stage sends (originals for edit previews and saves, a small preview for subject models).
 */
export function standingConsentText(stage: ConsentStage, host: string): string {
  const what = stage === 'develop-half' ? 'the original RAW files of your picks, to make their edit previews'
    : stage === 'export' ? 'the original RAW files of your saves, to make the saved files'
    : 'a small preview of each photo (never the RAW), for subject models';
  return [
    `Always send ${what}, to the InFlight processing service at ${host}, whenever that is estimated quicker, without asking each time.`,
    'Your originals are never changed. The service is built to delete each file when the job ends; it keeps no copies. InFlight cannot check that for itself.',
    'This lasts until you revoke it in Settings › Cloud processing. A different service address asks again.',
  ].join(' ');
}

/** The host part of a service address, for consent words ("127.0.0.1:8787", "processing.example"). */
export function endpointHost(endpoint: string): string {
  try { return new URL(endpoint).host; } catch { return endpoint; }
}
