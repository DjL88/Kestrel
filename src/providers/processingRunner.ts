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
  consentCoversPlan, parseProcessingEndpoint, parseServiceAbout, receiptText, type CloudJobConsent, type ProcessingFile,
  type ProcessingPlace, type ProcessingPlan, type ProcessingReceipt, type ProcessingServiceAbout,
} from '../core/processingTarget';
import { encodeProcessingRequest, parseResultFacts, RESULT_HEADER, resultLooksLike } from '../core/processingWire';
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
}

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

async function plainReason(response: Response): Promise<string> {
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

export function createCloudRunner(config: CloudRunnerConfig): ProcessingRunner {
  const fetcher = config.fetch ?? fetch;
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

      const receipt: ProcessingReceipt = {
        place: 'cloud', kind: plan.kind, sent: 0, returned: 0, failed: [], copiesDeletedConfirmed: 0,
        notSent: plan.staysOnDevice.length, cancelled: false,
      };
      const used = new Set<string>();
      const total = plan.run.length;
      const report = (done: number, current: string | null) => { try { options.onProgress?.({ done, total, current }); } catch { /* the caller's own error */ } };

      let reached = 0;
      for (let index = 0; index < total; index += 1) {
        const file = plan.run[index];
        if (options.signal?.aborted) { receipt.cancelled = true; break; }
        // Switched off in Settings part-way: the rest stays on this device.
        if (!stillOn()) { receipt.cancelled = true; break; }
        reached = index + 1;
        report(index, file.id);
        const source = sources(file.id);
        if (!source || source.file.id !== file.id) { receipt.failed.push({ id: file.id, reason: 'This photo is no longer open in InFlight.' }); continue; }
        let original: Uint8Array;
        try {
          const blob = await source.read();
          if (blob.size !== file.size) { receipt.failed.push({ id: file.id, reason: 'The file changed after you confirmed, so it was not sent.' }); continue; }
          original = new Uint8Array(await blob.arrayBuffer());
        } catch { receipt.failed.push({ id: file.id, reason: 'This file could not be read.' }); continue; }

        let body: Uint8Array;
        try { body = encodeProcessingRequest({ kind: plan.kind, recipe: source.recipe, output: plan.output }, original); }
        catch (error) { receipt.failed.push({ id: file.id, reason: error instanceof Error ? error.message : 'The edit settings could not be sent.' }); continue; }

        const deadline = AbortSignal.timeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
        const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
        let token: string | null = null;
        try { token = (await config.authorise?.()) ?? null; } catch { token = null; }
        const headers: Record<string, string> = { 'content-type': 'application/octet-stream' };
        if (token) headers.authorization = `Bearer ${token}`;

        receipt.sent += 1; // from here on, some or all of the bytes may have left this device
        let response: Response;
        try {
          response = await fetcher(base + PROCESS_PATH, { ...PRIVATE, method: 'POST', headers, body: body as BodyInit, signal });
        } catch {
          if (options.signal?.aborted) { receipt.cancelled = true; receipt.failed.push({ id: file.id, reason: 'Stopped.' }); break; }
          receipt.failed.push({ id: file.id, reason: deadline.aborted ? 'The service took too long.' : 'Could not reach the service.' });
          continue;
        }
        if (response.headers.get(KEPT_COPY_HEADER) === 'false') receipt.copiesDeletedConfirmed += 1;
        if (!response.ok) { receipt.failed.push({ id: file.id, reason: await plainReason(response) }); continue; }

        try {
          const facts = parseResultFacts(response.headers.get(RESULT_HEADER));
          if (!facts || facts.format !== plan.output.format || !facts.fromSensor) throw new Error('The service sent an answer InFlight could not check.');
          const bytes = await readCapped(response, resultLimit(facts.format, facts.width, facts.height), signal);
          if (!resultLooksLike(facts.format, bytes)) throw new Error('The service sent an answer InFlight could not check.');
          const type = facts.format === 'tiff16' ? 'image/tiff' : 'image/jpeg';
          await config.save(new Blob([bytes as BlobPart], { type }), exportFileName(file.name, facts.format, used));
          receipt.returned += 1;
        } catch (error) {
          if (options.signal?.aborted) { receipt.cancelled = true; receipt.failed.push({ id: file.id, reason: 'Stopped.' }); break; }
          receipt.failed.push({ id: file.id, reason: error instanceof Error && error.message.length <= MAX_REASON ? error.message : 'The result could not be saved.' });
        }
      }
      report(reached, null);
      return finish(receipt);
    },
  };
}
