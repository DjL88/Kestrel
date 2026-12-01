/**
 * Where a Job runs, behind one seam: `createDeviceRunner` (the V3 engine on this device, the default) and
 * `createCloudRunner` (the InFlight processing service at an address set in Settings; `services/processing/`).
 * Both take a plan from `planProcessingJob` (src/core/processingTarget.ts) and return a receipt for the Jobs bar.
 *
 * The cloud runner:
 * - does nothing on the network for a job the person has not confirmed (`confirmCloudJob`) for exactly these files;
 * - sends only the files in the plan, each with its recipe and the chosen output, and never a file name;
 * - refuses to send a file whose size changed since the person confirmed;
 * - never writes to an original: every result is a new file handed to `save`;
 * - believes nothing the service says until it is checked (file type, size limits, the "kept no copy" statement).
 *
 * No address and no credential are in this code. `authorise` may supply a bearer token at run time (the control plane's
 * session, later); without it, no authorization header is sent.
 */
import type { PhotoEdit } from '../core/photoEdits';
import { readProcessingSettings } from './processingSettings';
import {
  consentCoversPlan, parseProcessingEndpoint, parseServiceAbout, receiptText, serviceLanes, type CloudJobConsent, type ProcessingFile,
  type ProcessingPlace, type ProcessingPlan, type ProcessingReceipt, type ProcessingServiceAbout,
} from '../core/processingTarget';
import {
  encodeProcessingRequest, encodeUploadedJob, parseResultFacts, parseUploadedJobAnswer, parseUploadTicket, RESULT_HEADER, resultLooksLike,
  type ProcessingRequestHeader, type ProcessingResultFacts, type UploadedJobAnswer, type UploadTicket,
} from '../core/processingWire';
import type { V3Engine } from '../v3/contract';
import { exportFileName } from '../v3/engine/helpers';

export const PROCESS_PATH = '/v1/process';
export const ABOUT_PATH = '/v1/about';
/** Set by the service on every answer once it has read a request: its statement that it kept no copy. */
export const KEPT_COPY_HEADER = 'x-inflight-kept-copy';

/** One chosen photo, as the runner needs it. `read` gives the original's bytes; it is never written to. */
export interface ProcessingSource {
  file: ProcessingFile;
  recipe: PhotoEdit;
  read(): Promise<Blob>;
}

export interface ProcessingProgress { done: number; total: number; current: string | null }

export interface ProcessingRunOptions {
  /** Required for the cloud: the person's confirmation of this exact plan. */
  consent?: CloudJobConsent | null;
  onProgress?: (progress: ProcessingProgress) => void;
  signal?: AbortSignal;
}

export interface ProcessingRunResult { receipt: ProcessingReceipt; text: string }

export interface ProcessingRunner {
  place: ProcessingPlace;
  run(plan: ProcessingPlan, sources: (id: string) => ProcessingSource | undefined, options?: ProcessingRunOptions): Promise<ProcessingRunResult>;
}

const finish = (receipt: ProcessingReceipt): ProcessingRunResult => ({ receipt, text: receiptText(receipt) });

// ---------------------------------------------------------------- on this device

/**
 * Runs a job with the V3 engine already on this device: both kinds are the engine's own export (a `develop` job is a
 * full-size 16-bit TIFF), so device and cloud make the same files from the same recipe. Nothing is sent anywhere.
 */
export function createDeviceRunner(engine: Pick<V3Engine, 'exportPhotos'>): ProcessingRunner {
  return {
    place: 'device',
    async run(plan, _sources, options = {}) {
      if (plan.place !== 'device') throw new Error('This job is planned for the cloud.');
      if (plan.blocked) throw new Error(plan.blocked);
      const ids = plan.run.map((file) => file.id);
      const done = await engine.exportPhotos(
        { photoIds: ids, format: plan.output.format, longEdge: plan.output.longEdge, quality: plan.output.quality },
        (p) => options.onProgress?.({ done: p.done, total: p.total, current: p.current }),
        options.signal,
      );
      const failed = done.failed.map((f) => ({ id: f.id, reason: f.message }));
      return finish({
        place: 'device', kind: plan.kind, sent: ids.length, returned: Math.max(0, done.done - failed.length), failed,
        copiesDeletedConfirmed: 0, notSent: 0, cancelled: options.signal?.aborted === true,
      });
    },
  };
}

// ---------------------------------------------------------------- in the cloud

const PRIVATE = { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error', mode: 'cors' } as const;
const DEFAULT_TIMEOUT_MS = 15 * 60_000;
const MAX_REASON = 200;

/** Asks the service what it can do. Sends no photo and nothing about the person. */
export async function fetchServiceAbout(endpoint: string, options: { fetch?: typeof fetch; signal?: AbortSignal } = {}): Promise<ProcessingServiceAbout | null> {
  const base = parseProcessingEndpoint(endpoint);
  if (!base) return null;
  try {
    const response = await (options.fetch ?? fetch)(base + ABOUT_PATH, { ...PRIVATE, method: 'GET', signal: options.signal ?? AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    return parseServiceAbout(await response.json());
  } catch { return null; }
}

export async function plainReason(response: Response): Promise<string> {
  try {
    const body = await response.json() as { error?: { message?: unknown } };
    const message = body?.error?.message;
    if (typeof message === 'string' && message.trim()) return message.trim().slice(0, MAX_REASON);
  } catch { /* no readable reason */ }
  return response.status === 401 || response.status === 403 ? 'The service did not accept this app\'s sign-in.'
    : response.status === 413 ? 'The file is larger than the service accepts.'
    : response.status === 503 ? 'The service is busy. Try again later.'
    : `The service could not process this file (status ${response.status}).`;
}

/** The largest a returned file may be: what its stated size needs, with room for headers, and never above 2 GB. */
function resultLimit(format: 'jpeg' | 'tiff16', width: number, height: number): number {
  return Math.min(2 ** 31 - 1, width * height * (format === 'tiff16' ? 6 : 3) + 4 * 1024 * 1024);
}

async function readCapped(response: Response, limit: number, signal: AbortSignal): Promise<Uint8Array> {
  if (!response.body) throw new Error('The service sent an empty answer.');
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw new Error('The service sent a larger file than it said.');
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new Error('The service sent a larger file than it said.');
      parts.push(value);
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.byteLength; }
  return out;
}

// ---------------------------------------------------------------- one file on the service

export const UPLOADS_PATH = '/v1/uploads';
export const JOBS_PATH = '/v1/jobs';

export interface ServiceFile {
  header: Omit<ProcessingRequestHeader, 'protocol'>;
  /** The original, only read. */
  original: Blob;
}

export interface ServiceAnswer {
  bytes: Uint8Array;
  facts: ProcessingResultFacts;
  /** The service said, in the answer that handed over the result, that it kept no copy. */
  keptNoCopy: boolean;
  /** How it went: one request, or the two-step upload. */
  route: 'direct' | 'two-step';
  /** Bytes sent and milliseconds spent sending them (for the next break-even estimate). */
  sentBytes: number;
  sendMs: number;
}

/** A plain failure from the service path; `reached` says whether any of the photo may have left this device. */
export class ServiceError extends Error {
  constructor(message: string, readonly reached: boolean) { super(message.length <= MAX_REASON ? message : 'The service could not process this file.'); }
}

/** A signed address the service handed out: https, or http on this computer, and nothing that could carry a credential. */
export function safeAddress(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) return null;
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    return parsed.protocol === 'https:' || (parsed.protocol === 'http:' && local) ? parsed.href : null;
  } catch { return null; }
}

/**
 * One photo through the service, start to finish: in one request when it is small enough, else in two steps (a signed
 * upload address, then the job, then the result from a signed address). Every answer is checked before it is believed.
 * Throws a `ServiceError` with a plain reason; never retries on its own (the caller decides, e.g. to do it on the device).
 */
export async function processOnService(
  endpoint: string, about: Pick<ProcessingServiceAbout, 'directMaxBytes' | 'uploads' | 'maxInputBytes'>, file: ServiceFile,
  options: { fetch?: typeof fetch; token?: string | null; signal?: AbortSignal } = {},
): Promise<ServiceAnswer> {
  const base = parseProcessingEndpoint(endpoint);
  if (!base) throw new ServiceError('No cloud processing service is set in Settings.', false);
  const fetcher = options.fetch ?? fetch;
  const signal = options.signal;
  const auth: Record<string, string> = options.token ? { authorization: `Bearer ${options.token}` } : {};
  const size = file.original.size;
  if (size > about.maxInputBytes) throw new ServiceError('The file is larger than the service accepts.', false);
  const format = file.header.output.format;
  const call = async (url: string, init: RequestInit, reached: boolean) => {
    try { return await fetcher(url, { ...PRIVATE, ...init, signal }); } catch {
      throw new ServiceError(signal?.aborted ? 'Stopped.' : 'Could not reach the service.', reached);
    }
  };
  const check = (facts: ProcessingResultFacts | null) => {
    if (!facts || facts.format !== format || !facts.fromSensor) throw new ServiceError('The service sent an answer InFlight could not check.', true);
    return facts;
  };
  const read = async (response: Response, facts: ProcessingResultFacts) => {
    let bytes: Uint8Array;
    try { bytes = await readCapped(response, resultLimit(facts.format, facts.width, facts.height), signal ?? new AbortController().signal); }
    catch (error) { throw new ServiceError(signal?.aborted ? 'Stopped.' : error instanceof Error ? error.message : 'The result could not be read.', true); }
    if (!resultLooksLike(facts.format, bytes)) throw new ServiceError('The service sent an answer InFlight could not check.', true);
    return bytes;
  };

  if (size <= about.directMaxBytes || !about.uploads) {
    let prefix: Uint8Array;
    try { prefix = encodeProcessingRequest(file.header, new Uint8Array(0)); } catch (error) { throw new ServiceError(error instanceof Error ? error.message : 'The edit settings could not be sent.', false); }
    const started = Date.now();
    // The original is streamed from its Blob after the header: never copied into one big buffer here.
    const response = await call(base + PROCESS_PATH, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...auth }, body: new Blob([prefix as BlobPart, file.original]) }, true);
    const sendMs = Date.now() - started;
    const keptNoCopy = response.headers.get(KEPT_COPY_HEADER) === 'false';
    try {
      if (!response.ok) throw new ServiceError(await plainReason(response), true);
      const facts = check(parseResultFacts(response.headers.get(RESULT_HEADER)));
      return { bytes: await read(response, facts), facts, keptNoCopy, route: 'direct', sentBytes: size + prefix.byteLength, sendMs };
    } catch (error) {
      throw Object.assign(error instanceof ServiceError ? error : new ServiceError('The service could not process this file.', true), { keptNoCopy });
    }
  }

  // Two steps: ask for a signed upload address, PUT the original there, then run the job on it.
  const asked = await call(base + UPLOADS_PATH, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify({ bytes: size }) }, false);
  if (!asked.ok) throw new ServiceError(await plainReason(asked), false);
  let ticket: UploadTicket | null = null;
  try { ticket = parseUploadTicket(await asked.json()); } catch { ticket = null; }
  const putUrl = ticket ? safeAddress(ticket.url) : null;
  if (!ticket || !putUrl) throw new ServiceError('The service sent an upload address InFlight could not check.', false);
  const started = Date.now();
  const put = await call(putUrl, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: file.original }, true);
  const sendMs = Date.now() - started;
  if (!put.ok) throw new ServiceError(await plainReason(put), true);
  let job: string;
  try { job = encodeUploadedJob(file.header, ticket.id); } catch (error) { throw new ServiceError(error instanceof Error ? error.message : 'The edit settings could not be sent.', true); }
  const ran = await call(base + JOBS_PATH, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: job }, true);
  if (!ran.ok) throw Object.assign(new ServiceError(await plainReason(ran), true), { keptNoCopy: ran.headers.get(KEPT_COPY_HEADER) === 'false' });
  let answer: UploadedJobAnswer | null = null;
  try { answer = parseUploadedJobAnswer(await ran.json()); } catch { answer = null; }
  const getUrl = answer ? safeAddress(answer.result.url) : null;
  if (!answer || !getUrl) throw new ServiceError('The service sent an answer InFlight could not check.', true);
  const facts = check(answer.facts);
  const got = await call(getUrl, { method: 'GET' }, true);
  if (!got.ok) throw new ServiceError(await plainReason(got), true);
  return { bytes: await read(got, facts), facts, keptNoCopy: got.headers.get(KEPT_COPY_HEADER) === 'false', route: 'two-step', sentBytes: size, sendMs };
}

/** Runs `work` over `items`, at most `lanes` at a time, in order of starting. */
export async function inLanes<T>(items: readonly T[], lanes: number, work: (item: T, index: number) => Promise<void>, stop?: () => boolean): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length && !stop?.()) {
      const index = next;
      next += 1;
      await work(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(lanes, items.length)) }, lane));
}

export interface CloudRunnerConfig {
  /** The service address from Settings. */
  endpoint: string;
  /** Saves one new file (a download in the browser, a folder in the desktop app). Never an original's path. */
  save(file: Blob, fileName: string): Promise<void> | void;
  /** A bearer token for this run, or null for none. Never stored by the runner. */
  authorise?: () => Promise<string | null>;
  fetch?: typeof fetch;
  /** Per-file time limit (upload, processing and download). */
  timeoutMs?: number;
  /**
   * Whether cloud processing is still switched on in Settings. Checked before the first file is sent and again before
   * each file, so turning it off after confirming a job stops anything more leaving the device. Default: the saved
   * Settings (readProcessingSettings).
   */
  cloudStillOn?: () => boolean;
  /** What the service said about itself; without it, one file at a time in one request each. */
  service?: ProcessingServiceAbout | null;
  /**
   * Makes one file on this device instead, after the service could not. Resolves null when it worked, else the reason.
   * Without it, a file the service could not do is listed as failed with the service's reason.
   */
  fallback?: (id: string) => Promise<string | null>;
}

export function createCloudRunner(config: CloudRunnerConfig): ProcessingRunner {
  return {
    place: 'cloud',
    async run(plan, sources, options = {}) {
      if (plan.place !== 'cloud') throw new Error('This job is planned for this device.');
      if (plan.blocked) throw new Error(plan.blocked);
      if (!consentCoversPlan(options.consent, plan)) throw new Error('This cloud job has not been confirmed for these photos.');
      const stillOn = config.cloudStillOn ?? (() => readProcessingSettings().cloudEnabled);
      if (!stillOn()) throw new Error('Cloud processing is switched off in Settings, so nothing was sent.');
      const base = parseProcessingEndpoint(config.endpoint);
      if (!base) throw new Error('No cloud processing service is set in Settings.');
      const about = config.service ?? { directMaxBytes: Number.MAX_SAFE_INTEGER, uploads: false, maxInputBytes: Number.MAX_SAFE_INTEGER, concurrency: 1 };

      const receipt: ProcessingReceipt = {
        place: 'cloud', kind: plan.kind, sent: 0, returned: 0, failed: [], copiesDeletedConfirmed: 0,
        notSent: plan.staysOnDevice.length, cancelled: false, fellBack: 0,
      };
      const used = new Set<string>();
      const total = plan.run.length;
      let finished = 0;
      const report = (current: string | null) => { try { options.onProgress?.({ done: finished, total, current }); } catch { /* the caller's own error */ } };
      const stopNow = () => {
        if (options.signal?.aborted || !stillOn()) { receipt.cancelled = true; return true; }
        return false;
      };
      /** The service could not: make it here instead when we can, else list it with both reasons. */
      const elsewhere = async (id: string, reason: string) => {
        if (!config.fallback || options.signal?.aborted) { receipt.failed.push({ id, reason }); return; }
        let device: string | null;
        try { device = await config.fallback(id); } catch { device = 'It could not be made on this device either.'; }
        if (device === null) { receipt.returned += 1; receipt.fellBack = (receipt.fellBack ?? 0) + 1; }
        else receipt.failed.push({ id, reason: `${reason} ${device}`.slice(0, MAX_REASON) });
      };

      await inLanes(plan.run, serviceLanes(about), async (file) => {
        if (stopNow()) return;
        report(file.id);
        const source = sources(file.id);
        try {
          if (!source || source.file.id !== file.id) { receipt.failed.push({ id: file.id, reason: 'This photo is no longer open in InFlight.' }); return; }
          let original: Blob;
          try { original = await source.read(); } catch { receipt.failed.push({ id: file.id, reason: 'This file could not be read.' }); return; }
          if (original.size !== file.size) { receipt.failed.push({ id: file.id, reason: 'The file changed after you confirmed, so it was not sent.' }); return; }
          if (stopNow()) return;
          const deadline = AbortSignal.timeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
          const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
          let token: string | null = null;
          try { token = (await config.authorise?.()) ?? null; } catch { token = null; }
          receipt.sent += 1; // from here on, some or all of the bytes may have left this device
          let answer: ServiceAnswer;
          try {
            answer = await processOnService(config.endpoint, about, { header: { kind: plan.kind, recipe: source.recipe, output: plan.output }, original }, { fetch: config.fetch, token, signal });
          } catch (error) {
            const failure = error instanceof ServiceError ? error : new ServiceError('The service could not process this file.', true);
            if (!failure.reached) receipt.sent -= 1;
            if ((failure as ServiceError & { keptNoCopy?: boolean }).keptNoCopy) receipt.copiesDeletedConfirmed += 1;
            if (options.signal?.aborted) { receipt.cancelled = true; receipt.failed.push({ id: file.id, reason: 'Stopped.' }); return; }
            await elsewhere(file.id, deadline.aborted ? 'The service took too long.' : failure.message);
            return;
          }
          if (answer.keptNoCopy) receipt.copiesDeletedConfirmed += 1;
          try {
            const type = answer.facts.format === 'tiff16' ? 'image/tiff' : 'image/jpeg';
            await config.save(new Blob([answer.bytes as BlobPart], { type }), exportFileName(file.name, answer.facts.format, used));
            receipt.returned += 1;
          } catch {
            receipt.failed.push({ id: file.id, reason: 'The result could not be saved.' });
          }
        } finally {
          finished += 1;
          report(null);
        }
      }, () => receipt.cancelled);
      report(null);
      return finish(receipt);
    },
  };
}
