/**
 * Opt-in cloud analysis of the V3 subject stages (services/processing POST /v1/analyse). Off by default. A stage goes to
 * the cloud only when ALL of these hold, asked at every photo:
 *   - cloud processing is on in Settings with a service address (processingSettings.ts);
 *   - the person confirmed cloud analysis for this window, for this address (`confirmCloudAnalyse`);
 *   - the caller (src/v3/engine/pipelineRunners.ts) says the model is licence-allowed and switched on;
 *   - the service says it has that model (GET /v1/analyse), and
 *   - the estimate (src/core/analyseWire.ts analyseEstimate) says the cloud is clearly faster than this device, when
 *     this device can run that model itself. When it cannot (the pack is not downloaded, or not offered on this device,
 *     such as SAM 2.1 in a browser tab), the only alternative is no model at all, so there is nothing to race.
 * Only the small preview the device already made for its own models is sent (re-encoded as JPEG, at most 1024 px);
 * never the original. Any error answers undefined, and the caller runs that photo on the device.
 */
import {
  ANALYSE_PATH, analyseEstimate, encodeAnalyseRequest, type AnalyseAbout, type AnalyseAnswer, type AnalyseRequestHeader, type AnalyseTask,
} from '../core/analyseWire';
import { readMeasuredUplink, readProcessingSettings, readProcessingToken } from './processingSettings';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined;
const sessionStore = (): Store => (typeof sessionStorage === 'undefined' ? null : sessionStorage);

/** The address the person confirmed cloud analysis for, this window only. */
export const ANALYSE_CONSENT_KEY = 'inflight.processing.analyse.v1';

export function confirmCloudAnalyse(endpoint: string, storage: Store = sessionStore()): void {
  try { storage?.setItem(ANALYSE_CONSENT_KEY, endpoint); } catch { /* not confirmed */ }
}
export function stopCloudAnalyse(storage: Store = sessionStore()): void {
  try { storage?.removeItem(ANALYSE_CONSENT_KEY); } catch { /* nothing kept */ }
}
export function cloudAnalyseConfirmedFor(storage: Store = sessionStore()): string | null {
  try { return storage?.getItem(ANALYSE_CONSENT_KEY) || null; } catch { return null; }
}

export interface AnalyseRoute { endpoint: string; token: string | null }

/** The service to analyse with now, or null (cloud off, no address, or not confirmed for this address in this window). */
export function currentAnalyseRoute(): AnalyseRoute | null {
  const settings = readProcessingSettings();
  if (!settings.cloudEnabled || !settings.endpoint) return null;
  if (cloudAnalyseConfirmedFor() !== settings.endpoint) return null;
  return { endpoint: settings.endpoint, token: readProcessingToken() };
}

/** A picture to send: its size and how to get its JPEG bytes (made once per picture, shared by every stage). */
export interface SendablePicture { width: number; height: number; source: CanvasImageSource }

const jpegs = new WeakMap<object, Promise<Uint8Array>>();
export const PREVIEW_QUALITY = 0.92;

async function jpegOf(picture: SendablePicture): Promise<Uint8Array> {
  const key = picture.source as object;
  let made = jpegs.get(key);
  if (!made) {
    made = (async () => {
      const { width, height } = picture;
      if (typeof OffscreenCanvas === 'undefined') throw new Error('No canvas here.');
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('No canvas here.');
      context.drawImage(picture.source, 0, 0, width, height);
      return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: PREVIEW_QUALITY })).arrayBuffer());
    })();
    jpegs.set(key, made);
    made.catch(() => jpegs.delete(key));
  }
  return made;
}

export interface CloudAnalyseDeps {
  route?: () => AnalyseRoute | null;
  fetch?: typeof fetch;
  uplink?: () => number | null;
  now?: () => number;
  encode?: (picture: SendablePicture) => Promise<Uint8Array>;
}

export interface CloudAnalyser {
  /**
   * May this task go to the cloud for this photo now (route, service has the model, and faster than this device when
   * `deviceCanRun`)? Never sends a photo.
   */
  worthSending(task: AnalyseTask, picture: { width: number; height: number }, deviceCanRun?: boolean): Promise<boolean>;
  /**
   * One task on the service: the result and the model fact, or undefined when the cloud did not answer it (the caller
   * runs it on the device). Aborts with the signal.
   */
  run(task: AnalyseTask, picture: SendablePicture, extra: Omit<AnalyseRequestHeader, 'protocol' | 'tasks' | 'image'>, signal?: AbortSignal): Promise<{ answer: AnalyseAnswer } | undefined>;
  /** Device time for a task (ms), so the estimate follows this device. */
  recordDevice(task: AnalyseTask, ms: number): void;
}

const ABOUT_TTL_MS = 60_000;

export function createCloudAnalyser(deps: CloudAnalyseDeps = {}): CloudAnalyser {
  const route = deps.route ?? currentAnalyseRoute;
  const fetcher = deps.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const uplink = deps.uplink ?? (() => readMeasuredUplink());
  const now = deps.now ?? (() => Date.now());
  const encode = deps.encode ?? jpegOf;
  const deviceMs = new Map<AnalyseTask, number>();
  const cloudMs = new Map<AnalyseTask, number>();
  let about: { endpoint: string; at: number; value: Promise<AnalyseAbout | null> } | null = null;
  let roundTrip: number | null = null;

  const aboutOf = (r: AnalyseRoute): Promise<AnalyseAbout | null> => {
    if (!about || about.endpoint !== r.endpoint || now() - about.at > ABOUT_TTL_MS) {
      const value = (async () => {
        try {
          const response = await fetcher(`${r.endpoint.replace(/\/+$/, '')}${ANALYSE_PATH}`, { method: 'GET', headers: r.token ? { authorization: `Bearer ${r.token}` } : {} });
          if (!response.ok) return null;
          const body = await response.json() as AnalyseAbout;
          return body && Array.isArray(body.models) ? body : null;
        } catch { return null; }
      })();
      about = { endpoint: r.endpoint, at: now(), value };
    }
    return about.value;
  };

  const ewma = (map: Map<AnalyseTask, number>, task: AnalyseTask, ms: number) => {
    if (!(ms > 0) || !Number.isFinite(ms)) return;
    const was = map.get(task);
    map.set(task, was === undefined ? ms : was * 0.7 + ms * 0.3);
  };

  return {
    recordDevice: (task, ms) => ewma(deviceMs, task, ms),
    async worthSending(task, picture, deviceCanRun = true) {
      const r = route();
      if (!r) return false;
      const service = await aboutOf(r);
      const model = service?.models.find((m) => m.task === task);
      if (!model?.available) return false;
      if (!deviceCanRun) return true;
      const estimate = analyseEstimate({
        task, deviceMs: deviceMs.get(task) ?? null, serviceMs: cloudMs.get(task) ?? model.msPerPhoto,
        bytes: Math.round(picture.width * picture.height * 0.25), uplinkBytesPerSecond: uplink(), roundTripMs: roundTrip,
      });
      return estimate.place === 'cloud';
    },
    async run(task, picture, extra, signal) {
      const r = route();
      if (!r) return undefined;
      try {
        const bytes = await encode(picture);
        signal?.throwIfAborted?.();
        const body = encodeAnalyseRequest({ ...extra, tasks: [task], image: { format: 'jpeg', width: picture.width, height: picture.height } }, bytes);
        const started = now();
        const response = await fetcher(`${r.endpoint.replace(/\/+$/, '')}${ANALYSE_PATH}`, {
          method: 'POST', body: body as BodyInit, signal,
          headers: { 'content-type': 'application/octet-stream', ...(r.token ? { authorization: `Bearer ${r.token}` } : {}) },
        });
        if (!response.ok) return undefined;
        const answer = await response.json() as AnalyseAnswer;
        const fact = answer?.models?.[task];
        if (!answer || !answer.results || !fact) return undefined;
        // The estimate learns the service's own time per photo (its model run, not a one-off model load, and not time
        // spent waiting behind other photos), and the network's share: what is left of the elapsed time.
        const elapsed = now() - started;
        const served = (answer.timings?.totalMs ?? 0) + (answer.timings?.queuedMs ?? 0);
        if (fact.state === 'ran' && Number.isFinite(fact.runMs)) ewma(cloudMs, task, Math.max(1, fact.runMs!));
        if (Number.isFinite(served) && elapsed >= served) roundTrip = Math.round(roundTrip === null ? elapsed - served : roundTrip * 0.7 + (elapsed - served) * 0.3);
        // Only a model that ran (or was rightly not asked, species on a non-living subject) answers; anything else: the device.
        if (fact.state !== 'ran' && fact.state !== 'skipped') return undefined;
        return { answer };
      } catch (error) {
        if ((error as { name?: string } | null)?.name === 'AbortError') throw error;
        return undefined;
      }
    },
  };
}
