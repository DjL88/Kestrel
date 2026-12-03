/**
 * The hybrid pipeline's runner: one item of one heavy stage, sent where `routeStage` (src/core/processingTarget.ts) says,
 * and on this device the moment the cloud fails. The rules it keeps:
 *
 * - no connection, a timeout, a refusal or any service error: that item runs on this device at once, the job carries on,
 *   and nothing is lost or reported as failed; the connectivity provider is told, so the next item does not wait;
 * - the person stopping the job stops it (an abort is never turned into a device run);
 * - every item is counted where it ran, per stage, for the Jobs receipt ("12 in the cloud, 4 on this device —
 *   connection lost");
 * - going back online routes new items to the cloud again; items that already ran here stay done.
 *
 * Also the cloud half of the `develop-half` stage (the edit previews of picks): `developHalfOnService` and the wrapper
 * the V3 engine puts around the pipeline's half-size develop (`withHybridHalfDevelop`).
 */
import {
  emptyTally, routeStage, tallyText, type FallbackReason, type PipelineStage, type ProcessingServiceAbout, type RouteContext, type RouteItem,
  type RouteReason, type StageTally, PIPELINE_STAGES, parseProcessingEndpoint,
} from '../core/processingTarget';
import { failureReason, sharedConnectivity, type Connectivity } from './connectivity';
import { plainReason, safeAddress, UPLOADS_PATH, KEPT_COPY_HEADER } from './processingRunner';
import { parseUploadTicket } from '../core/processingWire';
import { stageConsents, type StageConsents } from './stageConsent';
import { cloudStageSwitches, readMeasuredUplink, readProcessingSettings, readProcessingToken } from './processingSettings';
import { runTicketSource, type RunTicketSource } from './runTickets';
import { RUN_TICKET_HEADER } from '../core/runTicket';

// ---------------------------------------------------------------- the ledger: where each stage's items ran

export interface HybridLedger {
  record(stage: PipelineStage, place: 'cloud' | 'device', fellBack?: FallbackReason | null): void;
  tally(stage: PipelineStage): StageTally;
  /** Stages that ran anything since the last reset, in pipeline order. */
  tallies(): StageTally[];
  subscribe(listener: () => void): () => void;
  reset(): void;
}

export function createLedger(): HybridLedger {
  const tallies = new Map<PipelineStage, StageTally>();
  const listeners = new Set<() => void>();
  return {
    record(stage, place, fellBack = null) {
      const t = tallies.get(stage) ?? emptyTally(stage);
      if (place === 'cloud') t.cloud += 1; else t.device += 1;
      if (place === 'device' && fellBack) { t.fellBack += 1; t.lastFallback = fellBack; }
      tallies.set(stage, t);
      for (const fn of listeners) { try { fn(); } catch { /* a listener's own error */ } }
    },
    tally: (stage) => ({ ...(tallies.get(stage) ?? emptyTally(stage)) }),
    tallies: () => PIPELINE_STAGES.filter((s) => tallies.has(s)).map((s) => ({ ...tallies.get(s)! })),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    reset() { tallies.clear(); for (const fn of listeners) { try { fn(); } catch { /* ignore */ } } },
  };
}

/** The one ledger of this window (the Jobs screen reads it). */
export const hybridLedger = createLedger();

// ---------------------------------------------------------------- one item

export interface HybridTask<T> {
  stage: PipelineStage;
  item: RouteItem;
  /** Read when the item starts, so a Settings change or a lost connection counts for the very next item. */
  context: () => RouteContext;
  connectivity: Pick<Connectivity, 'reportFailure' | 'reportSuccess' | 'snapshot'>;
  ledger?: HybridLedger;
  cloud(signal: AbortSignal): Promise<T>;
  device(): Promise<T>;
  /** The person's own stop. */
  signal?: AbortSignal;
}

export interface HybridOutcome<T> { value: T; place: 'cloud' | 'device'; reason: RouteReason; fellBack: FallbackReason | null }

/** Aborts when either does (AbortSignal.any where the platform has it). */
function eitherSignal(a: AbortSignal, b: AbortSignal): AbortSignal {
  const any = (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any;
  if (any) return any([a, b]);
  const controller = new AbortController();
  const stop = (s: AbortSignal) => () => controller.abort(s.reason);
  if (a.aborted || b.aborted) controller.abort();
  a.addEventListener('abort', stop(a), { once: true });
  b.addEventListener('abort', stop(b), { once: true });
  return controller.signal;
}

const isAbort = (error: unknown) => (error as { name?: string } | null)?.name === 'AbortError';

export async function runHybrid<T>(task: HybridTask<T>): Promise<HybridOutcome<T>> {
  // A queued item can already have been stopped, and a native worker can reply after Stop.
  task.signal?.throwIfAborted();
  const runHere = () => {
    task.signal?.throwIfAborted();
    return task.device();
  };
  const ledger = task.ledger ?? hybridLedger;
  const route = routeStage(task.stage, task.item, task.context());
  if (route.place === 'device') {
    const value = await runHere();
    task.signal?.throwIfAborted();
    // A route that stayed here only because the connection is known lost reads as a fallback in the receipt.
    const lost: FallbackReason | null = route.reason === 'offline' ? 'offline' : route.reason === 'unreachable' ? (task.connectivity.snapshot().reason ?? 'offline') : null;
    ledger.record(task.stage, 'device', lost);
    return { value, place: 'device', reason: route.reason, fellBack: lost };
  }
  const limiter = new AbortController();
  const timer = setTimeout(() => limiter.abort(Object.assign(new Error('The service took too long.'), { name: 'TimeoutError' })), route.timeoutMs ?? 30_000);
  const limit = limiter.signal;
  const signal = task.signal ? eitherSignal(task.signal, limit) : limit;
  try {
    signal.throwIfAborted();
    const value = await task.cloud(signal);
    signal.throwIfAborted();
    clearTimeout(timer);
    task.connectivity.reportSuccess();
    ledger.record(task.stage, 'cloud');
    return { value, place: 'cloud', reason: route.reason, fellBack: null };
  } catch (error) {
    clearTimeout(timer);
    task.signal?.throwIfAborted();
    const why: FallbackReason = limit.aborted ? 'timeout' : isAbort(error) ? 'timeout' : failureReason(error, task.connectivity.snapshot().online);
    task.connectivity.reportFailure(why);
    const value = await runHere();
    task.signal?.throwIfAborted();
    ledger.record(task.stage, 'device', why);
    return { value, place: 'device', reason: route.reason, fellBack: why };
  }
}

export { tallyText };

// ---------------------------------------------------------------- develop-half on the service

export const DEVELOP_HALF_PATH = '/v1/stages/develop-half';
/** The answer's facts header: `{ protocol, stage, width, height, fullSize, keptCopy }`. */
export const STAGE_HEADER = 'x-inflight-stage';

export interface HalfDevelopAnswer { picture: ArrayBuffer; fullSize: { width: number; height: number } | null }

/** A failed service call, with the HTTP status when there was one (4xx: a refusal; else an error). */
export class StageError extends Error {
  constructor(message: string, readonly status: number | null, readonly reached: boolean) { super(message); }
}

const PRIVATE = { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error', mode: 'cors' } as const;

/**
 * The half-size 16-bit develop of one RAW on the service, in `developRaw16HalfInBrowser`'s shape exactly (the
 * `parseRgb16` layout and the full develop's size), checked before it is believed: the stated size must match the
 * picture's own header and its length. One request when small enough, else the two-step upload.
 */
export async function developHalfOnService(
  endpoint: string, about: Pick<ProcessingServiceAbout, 'directMaxBytes' | 'uploads' | 'maxInputBytes'>, file: Blob,
  options: { token?: string | null; ticket?: string | null; signal?: AbortSignal; fetch?: typeof fetch } = {},
): Promise<HalfDevelopAnswer> {
  const base = parseProcessingEndpoint(endpoint);
  if (!base) throw new StageError('No cloud processing service is set in Settings.', null, false);
  if (file.size > about.maxInputBytes) throw new StageError('The file is larger than the service accepts.', 413, false);
  const fetcher = options.fetch ?? fetch;
  // A cloud-run ticket pays for this photo in place of the shared token (src/core/runTicket.ts).
  const auth: Record<string, string> = options.ticket ? { [RUN_TICKET_HEADER]: options.ticket } : options.token ? { authorization: `Bearer ${options.token}` } : {};
  const call = async (url: string, init: RequestInit, reached: boolean) => {
    try { return await fetcher(url, { ...PRIVATE, ...init, signal: options.signal }); } catch (error) {
      if (isAbort(error) || (error as { name?: string })?.name === 'TimeoutError') throw error;
      throw new StageError('Could not reach the service.', null, reached);
    }
  };
  let response: Response;
  if (file.size <= about.directMaxBytes || !about.uploads) {
    response = await call(base + DEVELOP_HALF_PATH, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...auth }, body: file }, true);
  } else {
    const asked = await call(base + UPLOADS_PATH, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify({ bytes: file.size }) }, false);
    if (!asked.ok) throw new StageError(await plainReason(asked), asked.status, false);
    let ticket = null;
    try { ticket = parseUploadTicket(await asked.json()); } catch { ticket = null; }
    const putUrl = ticket ? safeAddress(ticket.url) : null;
    if (!ticket || !putUrl) throw new StageError('The service sent an upload address InFlight could not check.', null, false);
    const put = await call(putUrl, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: file }, true);
    if (!put.ok) throw new StageError(await plainReason(put), put.status, true);
    response = await call(base + DEVELOP_HALF_PATH, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify({ upload: ticket.id }) }, true);
  }
  if (!response.ok) throw new StageError(await plainReason(response), response.status, true);
  let facts: { stage?: unknown; width?: unknown; height?: unknown; fullSize?: unknown } | null = null;
  try { facts = JSON.parse(response.headers.get(STAGE_HEADER) ?? 'null'); } catch { facts = null; }
  const picture = await response.arrayBuffer();
  const width = Number(facts?.width), height = Number(facts?.height);
  const view = picture.byteLength >= 8 ? new DataView(picture) : null;
  const ok = facts?.stage === 'develop-half' && view && Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
    && view.getUint32(0, true) === width && view.getUint32(4, true) === height && picture.byteLength === 8 + width * height * 6;
  if (!ok) throw new StageError('The service sent an answer InFlight could not check.', null, true);
  const full = facts?.fullSize as { width?: unknown; height?: unknown } | null | undefined;
  const fullSize = full && Number.isSafeInteger(full.width) && Number.isSafeInteger(full.height) && (full.width as number) > 0 && (full.height as number) > 0
    ? { width: full.width as number, height: full.height as number } : null;
  void response.headers.get(KEPT_COPY_HEADER);
  return { picture, fullSize };
}

// ---------------------------------------------------------------- the engine's wiring for edit previews

/** What the V3 engine knows about a photo for routing its half-size develop. */
export interface HalfDevelopHost {
  /** The original (a desktop project's linked file is read now). */
  fileOf(id: string): Blob | null | Promise<Blob | null>;
  /** Megapixels of the sensor, when known (the photo's EXIF or developed size). */
  megapixelsOf(id: string): number | null;
  /** The photo on screen. */
  onScreen(id: string): boolean;
  /** Picks waiting for their half-size develop: the batch a consent is asked for, and the service could work on at once. */
  batch(): { id: string; bytes: number }[];
}

type HalfRunner = (id: string, signal: AbortSignal) => Promise<unknown>;

/** The service's `/v1/about`, asked once a minute at most while cloud processing is on. */
export interface AboutCache {
  get(): ProcessingServiceAbout | null;
  refresh(): void;
  /** Resolves once the service has answered for the current address, or after `timeoutMs` (never waits longer). */
  ready(timeoutMs: number): Promise<ProcessingServiceAbout | null>;
}

export function createAboutCache(endpoint: () => string | null, ask: (endpoint: string) => Promise<ProcessingServiceAbout | null>, now: () => number = Date.now, everyMs = 60_000): AboutCache {
  let value: ProcessingServiceAbout | null = null;
  let askedAt = -Infinity;
  let askedFor: string | null = null;
  let asking: Promise<void> | null = null;
  const get = () => (askedFor === endpoint() ? value : null);
  const refresh = () => {
    const at = endpoint();
    if (!at || asking || (askedFor === at && now() - askedAt < everyMs)) return;
    askedAt = now();
    asking = ask(at).then((about) => { askedFor = at; value = about; }, () => { askedFor = at; value = null; }).finally(() => { asking = null; });
  };
  return {
    get, refresh,
    async ready(timeoutMs) {
      if (askedFor === endpoint()) return get();
      refresh();
      if (!asking) return get();
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([asking, new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
      clearTimeout(timer);
      return get();
    },
  };
}

/**
 * The pipeline's half-size develop, routed. Settings › Cloud processing › Edit previews only makes the stage eligible:
 * a photo goes to the service only once the person has confirmed a batch naming it at this address (stageConsent.ts),
 * and the router says it is quicker. When the cloud would be quicker but nothing is confirmed yet, the batch is asked
 * for and this photo runs here now (a background stage never waits for, or sends without, a confirmation). Any failure
 * also runs here. The answer is the same shape either way, so the pipeline cannot tell where it ran.
 */
/** The longest a photo waits for the service's first `/v1/about` answer before it is routed. */
export const ABOUT_WAIT_MS = 3_000;

export function withHybridHalfDevelop(device: HalfRunner | undefined, host: HalfDevelopHost, about: AboutCache, deps: {
  connectivity?: () => Connectivity; ledger?: HybridLedger; settings?: typeof readProcessingSettings; token?: () => string | null;
  consents?: StageConsents; fetch?: typeof fetch;
  /** Cloud runs (runTickets.ts); default this window's source. With a service that takes tickets, each photo pays with one. */
  tickets?: () => RunTicketSource | null;
} = {}): HalfRunner | undefined {
  if (!device) return undefined;
  const settingsOf = deps.settings ?? readProcessingSettings;
  const connectivityOf = deps.connectivity ?? (() => sharedConnectivity(() => settingsOf().endpoint));
  const consents = deps.consents ?? stageConsents;
  return async (id, signal) => {
    signal.throwIfAborted();
    const settings = settingsOf();
    if (!settings.cloudEnabled || !settings.endpoint) return device(id, signal);
    const file = await host.fileOf(id);
    signal.throwIfAborted();
    if (!file) return device(id, signal);
    const endpoint = settings.endpoint;
    const connectivity = connectivityOf();
    // Not even the service's description is asked for while there is no connection.
    const link = connectivity.snapshot();
    // The first background photos wait briefly (never more than ABOUT_WAIT_MS) for the service's first answer, so a slow answer does
    // not route them as if there were no service. Later ones only refresh in the background.
    if (link.online && link.service !== 'unreachable') {
      // The photo on screen never waits on the network.
      if (about.get() || host.onScreen(id)) about.refresh(); else await about.ready(ABOUT_WAIT_MS);
    }
    signal.throwIfAborted();
    const item = { id, bytes: file.size, megapixels: host.megapixelsOf(id), isRaw: true, onScreen: host.onScreen(id) };
    const context = (consent: boolean): RouteContext => {
      const switches = cloudStageSwitches(settingsOf());
      return {
        settings: settingsOf(), stages: switches, consent: consent && settingsOf().endpoint === endpoint, connection: connectivity.snapshot(),
        service: about.get(), uplinkBytesPerSecond: readMeasuredUplink(), batch: Math.max(1, host.batch().length),
      };
    };
    // Would the cloud be chosen if the person had confirmed? Then ask for the batch; this photo still runs here now.
    if (!consents.covers('develop-half', id, endpoint) && routeStage('develop-half', item, context(true)).place === 'cloud') {
      consents.ask('develop-half', endpoint, host.batch());
    }
    const outcome = await runHybrid({
      stage: 'develop-half', signal, ledger: deps.ledger, connectivity, item,
      context: () => context(consents.covers('develop-half', id, endpoint)),
      cloud: async (s) => {
        const service = about.get()!;
        const tickets = service.tickets ? (deps.tickets ?? runTicketSource)() : null;
        if (!tickets) return developHalfOnService(endpoint, service, file, { token: (deps.token ?? readProcessingToken)(), signal: s, fetch: deps.fetch });
        const ticket = await tickets.ticketFor('preview', id, Math.max(1, host.batch().length), host.megapixelsOf(id) ?? undefined);
        s.throwIfAborted();
        if (!ticket) throw new StageError('No cloud runs left.', 402, false);
        try {
          return await developHalfOnService(endpoint, service, file, { ticket, signal: s, fetch: deps.fetch });
        } catch (error) {
          if ((error as StageError | null)?.status === 402) tickets.spent('preview', ticket);
          throw error;
        }
      },
      device: () => device(id, signal),
    });
    return outcome.value;
  };
}
