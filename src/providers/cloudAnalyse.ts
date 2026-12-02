/**
 * Opt-in cloud analysis of the V3 subject stages (services/processing POST /v1/analyse), as the `analyse` stage of the
 * one hybrid router (`routeStage` in src/core/processingTarget.ts, `runHybrid` in ./hybridPipeline.ts). Off by default.
 * Whether a photo's model runs in the cloud is decided there, for every photo, from: cloud processing on with an
 * address; Settings › Cloud processing › Subject models switched on (its consent recorded); a network and a service not
 * known to be unreachable; the service listing the stage and this model in GET /v1/about; and the estimate saying it is
 * faster. The licence gate and the person's own Models switch are asked first by the caller
 * (src/v3/engine/pipelineRunners.ts). Only the small preview the device already made for its own models is sent
 * (re-encoded as JPEG, at most 1024 px); never the original. Any failure runs that photo on the device (runHybrid), the
 * connectivity provider is told, and Jobs › "Where work ran" counts it.
 */
import { routeStage, serviceLanes, type FallbackReason, type RouteContext, type RouteItem } from '../core/processingTarget';
import { ANALYSE_PATH, DEFAULT_DEVICE_MS, DEFAULT_SERVICE_MS, encodeAnalyseRequest, type AnalyseAnswer, type AnalyseRequestHeader, type AnalyseTask } from '../core/analyseWire';
import { sharedConnectivity, type Connectivity } from './connectivity';
import { createAboutCache, createLedger, hybridLedger, runHybrid, StageError, type AboutCache, type HybridLedger } from './hybridPipeline';
import { fetchServiceAbout } from './processingRunner';
import { cloudStageSwitches, readMeasuredUplink, readProcessingSettings, readProcessingToken } from './processingSettings';
import { stageConsents, type StageConsents } from './stageConsent';
import { runTicketSource, type RunTicketSource } from './runTickets';
import { RUN_TICKET_HEADER } from '../core/runTicket';

/** A picture to send: its size and its pixels (encoded once per picture, shared by every stage). */
export interface SendablePicture { width: number; height: number; source: CanvasImageSource; /** The photo, for its per-batch consent. */ photoId?: string }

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
  settings?: typeof readProcessingSettings;
  switches?: () => ReturnType<typeof cloudStageSwitches>;
  token?: () => string | null;
  connectivity?: () => Pick<Connectivity, 'snapshot' | 'reportFailure' | 'reportSuccess'>;
  about?: Pick<AboutCache, 'get' | 'refresh'>;
  fetch?: typeof fetch;
  uplink?: () => number | null;
  encode?: (picture: SendablePicture) => Promise<Uint8Array>;
  ledger?: HybridLedger;
  /** The per-batch consents (default: this window's one store, src/providers/stageConsent.ts). */
  consents?: Pick<StageConsents, 'covers' | 'ask' | 'declined' | 'pending' | 'subscribe'>;
  /** The photos the pipeline is about to analyse (id, preview bytes), so the person is asked once for the whole batch. */
  batch?: () => { id: string; bytes: number }[];
  /** The photo on screen (the router's "never block the screen" rule: it never waits for the consent card). */
  onScreen?: (photoId: string) => boolean;
  /** How long a photo waits for the person's answer before it runs here (default ANSWER_WAIT_MS). */
  answerWaitMs?: number;
  /**
   * Cloud runs (src/providers/runTickets.ts): with a source and a service that takes tickets, each photo goes with a
   * ticket instead of the shared token; no runs left: the photo is done here ("no cloud runs left" in Jobs).
   * Default: this window's source, set only while the plans switch is on and someone is signed in.
   */
  tickets?: () => RunTicketSource | null;
}

export interface CloudPlaced<T> { value: T | null; place: 'cloud' | 'device' }

export interface CloudAnalyser {
  /** Would the router send this model's work to the cloud now? Never sends a photo. */
  mayUse(task: AnalyseTask, modelId: string): Promise<boolean>;
  /**
   * One model for one photo through the router: in the cloud when routed there and it answers (`read` picks this
   * model's result out of the answer; undefined counts as a failure), else `device()`.
   */
  run<T>(task: AnalyseTask, modelId: string, picture: SendablePicture, extra: Omit<AnalyseRequestHeader, 'protocol' | 'tasks' | 'image'>,
    read: (answer: AnalyseAnswer) => T | null | undefined, device: () => Promise<T | null>, signal: AbortSignal): Promise<CloudPlaced<T>>;
  /**
   * Every model of this photo has run (the pipeline's `modelsDone`): it is counted ONCE in Jobs › "Where work ran" —
   * in the cloud only if every model that was routed ran there, else on this device with the last fallback's reason.
   * A photo whose models all ran here without being routed (cloud off) is not counted.
   */
  photoDone(source: CanvasImageSource): void;
  /** This device's own time for a model (ms) on a preview of `megapixels`, so the router's estimate follows this device. */
  recordDevice(task: AnalyseTask, ms: number, megapixels: number): void;
  /** Photos the service takes at once across its instances, as it last said (0 while it has not answered). */
  lanes(): number;
}

/** Bytes a preview is expected to take as JPEG (for the estimate, before it is encoded). */
const expectedBytes = (width: number, height: number) => Math.max(1, Math.round(width * height * 0.25));
/**
 * The longest a photo waits for the person's answer to the batch request (the Jobs bar's card) before it runs on this
 * device. "Keep on this device" ends the wait at once; so does a confirmation. Nothing is sent without one.
 */
export const ANSWER_WAIT_MS = 15_000;

/** The longest the first routed photo waits for the service's description. */
export const ABOUT_WAIT_MS = 3_000;
const isAbort = (error: unknown) => ['AbortError', 'TimeoutError'].includes((error as { name?: string } | null)?.name ?? '');

export function createCloudAnalyser(deps: CloudAnalyseDeps = {}): CloudAnalyser {
  const settingsOf = deps.settings ?? readProcessingSettings;
  const switchesOf = deps.switches ?? (() => cloudStageSwitches(settingsOf()));
  const connectivityOf = deps.connectivity ?? (() => sharedConnectivity(() => settingsOf().endpoint));
  const about = deps.about ?? createAboutCache(() => settingsOf().endpoint, (at) => fetchServiceAbout(at));
  const fetcher = deps.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const encode = deps.encode ?? jpegOf;
  const ticketsOf = deps.tickets ?? runTicketSource;
  /** A name for each photo's preview, so its model calls take one place on a ticket. */
  const photoNames = new WeakMap<object, string>();
  let named = 0;
  const photoName = (picture: SendablePicture) => {
    if (picture.photoId) return picture.photoId;
    const key = picture.source as object;
    let name = photoNames.get(key);
    if (!name) { name = `preview-${(named += 1)}`; photoNames.set(key, name); }
    return name;
  };
  /** The ticket source to pay with, when the service takes tickets; null: the shared token, as before. */
  const payingWith = () => (about.get()?.tickets ? ticketsOf() : null);
  /** Per photo (its preview), where its routed model calls ran, until `photoDone`. */
  const photos = new WeakMap<object, { cloud: number; device: number; fellBack: FallbackReason | null }>();
  /** ms per megapixel of preview, per model, measured on this device and on the service (its own run time, not loads or queues). */
  const deviceRate = new Map<AnalyseTask, number>();
  const serviceRate = new Map<AnalyseTask, number>();
  const learn = (map: Map<AnalyseTask, number>, task: AnalyseTask, rate: number) => {
    if (!(rate > 0) || !Number.isFinite(rate)) return;
    const was = map.get(task);
    map.set(task, was === undefined ? rate : was * 0.7 + rate * 0.3);
  };
  /** Until measured, this route's per-model defaults (src/core/analyseWire.ts) for a 512 px preview. */
  const PREVIEW_MP = (512 * 341) / 1e6;

  const consents = deps.consents ?? stageConsents;
  /** Wait until the request naming this photo is answered (confirmed, declined, withdrawn), the wait runs out, or a stop. */
  const answerFor = (endpoint: string, id: string, signal: AbortSignal) => new Promise<void>((resolve) => {
    const answered = () => consents.covers('analyse', id, endpoint) || consents.declined('analyse', id, endpoint)
      || !consents.pending().some((r) => r.stage === 'analyse' && r.endpoint === endpoint && r.ids.includes(id));
    if (answered() || signal.aborted) { resolve(); return; }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const done = () => { unsubscribe(); if (timer) clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
    const unsubscribe = consents.subscribe(() => { if (answered()) done(); });
    timer = setTimeout(done, deps.answerWaitMs ?? ANSWER_WAIT_MS);
    signal.addEventListener('abort', done, { once: true });
  });
  const context = (task: AnalyseTask, modelId: string, consent: boolean): RouteContext => {
    const switches = switchesOf();
    const connection = connectivityOf().snapshot();
    // Not even the service's description is asked for while cloud is off or there is no connection.
    if (switches.analyse && connection.online && connection.service !== 'unreachable') about.refresh();
    return {
      settings: settingsOf(), stages: switches, consent: switches.analyse === true && consent, connection,
      service: about.get(), uplinkBytesPerSecond: (deps.uplink ?? readMeasuredUplink)(),
      deviceMsPerMegapixel: deviceRate.get(task) ?? DEFAULT_DEVICE_MS[task] / PREVIEW_MP, model: modelId,
      serviceMsPerMegapixel: serviceRate.get(task) ?? DEFAULT_SERVICE_MS[task] / PREVIEW_MP,
    };
  };
  /**
   * With Subject models on and a connection, the service's description is asked for and waited on briefly (at most
   * ABOUT_WAIT_MS) before the first photo is routed, so the first photos are not routed here only because it had not
   * answered yet. Off, or offline: nothing is asked.
   */
  const aboutReady = async () => {
    if (about.get() || !switchesOf().analyse) return;
    const link = connectivityOf().snapshot();
    if (!link.online || link.service === 'unreachable') return;
    about.refresh();
    for (let waited = 0; !about.get() && waited < ABOUT_WAIT_MS; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
  };
  const itemOf = (id: string, width: number, height: number): RouteItem => ({ id, bytes: expectedBytes(width, height), megapixels: (width * height) / 1e6, isRaw: false });

  return {
    lanes() {
      const service = about.get();
      // No runs left for a while: nothing goes wide to the cloud (each photo is done here).
      if (service?.tickets && ticketsOf()?.blocked('analyse')) return 0;
      return service ? serviceLanes(service) : 0;
    },
    recordDevice(task, ms, megapixels) {
      if (megapixels > 0) learn(deviceRate, task, ms / megapixels);
    },
    photoDone(source) {
      const seen = photos.get(source as object);
      if (!seen) return;
      photos.delete(source as object);
      const ledger = deps.ledger ?? hybridLedger;
      if (seen.device === 0) ledger.record('analyse', 'cloud');
      else ledger.record('analyse', 'device', seen.fellBack);
    },
    async mayUse(task, modelId) {
      await aboutReady();
      // Eligible (consent assumed): the stage runs, and `run` asks for consent before anything is sent.
      return routeStage('analyse', itemOf('probe', 512, 512), context(task, modelId, true)).place === 'cloud';
    },
    async run(task, modelId, picture, extra, read, device, signal) {
      await aboutReady();
      // Settings only makes the stage eligible. A photo is sent only when a confirmed batch covers it at this address
      // (src/providers/stageConsent.ts). When it would be routed to the cloud but is not covered, it is added to the
      // pending request (the Jobs bar's card) and runs on this device now; nothing of it is sent.
      const endpoint = settingsOf().endpoint;
      const id = picture.photoId ?? null;
      const covered = () => !!endpoint && !!id && consents.covers('analyse', id, endpoint);
      const onScreen = !!id && (deps.onScreen?.(id) ?? false);
      const item = { ...itemOf(id ?? task, picture.width, picture.height), ...(onScreen ? { onScreen: true } : {}) };
      if (endpoint && id && !covered() && routeStage('analyse', item, context(task, modelId, true)).place === 'cloud') {
        const others = (deps.batch?.() ?? []).filter((b) => b.id !== id);
        consents.ask('analyse', endpoint, [{ id, bytes: item.bytes }, ...others]);
        // The photo on screen runs here at once (the request still goes up for the rest); others wait for the answer.
        if (!onScreen) await answerFor(endpoint, id, signal);
      }
      const outcome = await runHybrid({
        stage: 'analyse', item, context: () => context(task, modelId, covered()), connectivity: connectivityOf(),
        // A throwaway ledger per model call: the photo is counted once, in photoDone.
        ledger: createLedger(), signal,
        cloud: async (limit) => {
          const endpoint = settingsOf().endpoint;
          if (!endpoint) throw new StageError('No cloud processing service is set in Settings.', null, false);
          // Paid with cloud runs when the service takes tickets: a ticket instead of the token, or no runs and done here.
          const tickets = payingWith();
          const ticket = tickets ? await tickets.ticketFor('analyse', photoName(picture), Math.max(1, (deps.batch?.() ?? []).length)) : null;
          if (tickets && !ticket) throw new StageError('No cloud runs left.', 402, false);
          const bytes = await encode(picture);
          const token = ticket ? null : (deps.token ?? readProcessingToken)();
          let response: Response;
          try {
            response = await fetcher(`${endpoint.replace(/\/+$/, '')}${ANALYSE_PATH}`, {
              method: 'POST', signal: limit, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
              body: encodeAnalyseRequest({ ...extra, tasks: [task], image: { format: 'jpeg', width: picture.width, height: picture.height } }, bytes) as BodyInit,
              headers: { 'content-type': 'application/octet-stream', ...(ticket ? { [RUN_TICKET_HEADER]: ticket } : token ? { authorization: `Bearer ${token}` } : {}) },
            });
          } catch (error) {
            if (isAbort(error)) throw error;
            throw new StageError('Could not reach the service.', null, false);
          }
          // The ticket is used up there (another device, a restart): the next photo gets a new one.
          if (ticket && response.status === 402) tickets!.spent('analyse', ticket);
          if (!response.ok) throw new StageError('The service did not analyse this preview.', response.status, true);
          const answer = await response.json() as AnalyseAnswer;
          const fact = answer?.models?.[task];
          // Only a model that ran (or rightly was not asked: species on a non-living subject) answers; anything else fails over.
          if (!answer?.results || !fact || (fact.state !== 'ran' && fact.state !== 'skipped')) throw new StageError('The service could not run this model.', null, true);
          if (fact.state === 'ran' && Number.isFinite(fact.runMs)) learn(serviceRate, task, Math.max(1, fact.runMs!) / ((picture.width * picture.height) / 1e6));
          const value = read(answer);
          if (value === undefined) throw new StageError('The service sent an answer InFlight could not check.', null, true);
          return value;
        },
        device,
      });
      const seen = photos.get(picture.source as object) ?? { cloud: 0, device: 0, fellBack: null };
      if (outcome.place === 'cloud') seen.cloud += 1; else { seen.device += 1; if (outcome.fellBack) seen.fellBack = outcome.fellBack; }
      photos.set(picture.source as object, seen);
      return { value: outcome.value, place: outcome.place };
    },
  };
}
