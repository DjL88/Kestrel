/**
 * Whether the processing service can be reached right now, for the hybrid pipeline's router (`routeStage` in
 * src/core/processingTarget.ts). Three sources, combined:
 *
 * 1. the platform's own network state: `navigator.onLine` and its `online`/`offline` events (the desktop app's
 *    WebView2 and WKWebView report the system's network state through the same API, so there is no adapter of its own);
 * 2. a cheap `GET /healthz` probe with a short timeout, repeated with backoff (2 s, 5 s, 15 s, 30 s, then every minute)
 *    while the service is unreachable;
 * 3. what the runners saw: a failed send marks the service unreachable at once, so the next item goes to this device
 *    without waiting for its own timeout; a success marks it reachable.
 *
 * Nothing about a photo or the person is sent: the probe is a bare GET. Nothing here decides where work runs; it only
 * says what it knows, and "unknown" never counts as reachable for the photo on screen.
 */
import type { ConnectionState, FallbackReason } from '../core/processingTarget';
import { parseProcessingEndpoint } from '../core/processingTarget';

export const HEALTH_PATH = '/healthz';
export const PROBE_TIMEOUT_MS = 2_500;
export const BACKOFF_MS: readonly number[] = [2_000, 5_000, 15_000, 30_000, 60_000];
/** A "reachable" older than this is "unknown" again (for the photo on screen). */
export const REACHABLE_FOR_MS = 60_000;

export interface ConnectivitySnapshot extends ConnectionState {
  /** Why the service was last marked unreachable. */
  reason: FallbackReason | null;
  /** When the next probe runs while unreachable (ms since epoch), else null. */
  retryAt: number | null;
}

export interface Connectivity {
  snapshot(): ConnectivitySnapshot;
  subscribe(listener: (state: ConnectivitySnapshot) => void): () => void;
  /** Ask `/healthz` now. */
  probe(): Promise<ConnectivitySnapshot>;
  /** A runner's send failed: the service counts as unreachable until a probe or a send succeeds. */
  reportFailure(reason: FallbackReason): void;
  reportSuccess(): void;
  dispose(): void;
}

type Timer = ReturnType<typeof setTimeout>;
interface EventSource { addEventListener(type: string, fn: () => void): void; removeEventListener(type: string, fn: () => void): void }

export interface ConnectivityOptions {
  endpoint: () => string | null;
  fetch?: typeof fetch;
  now?: () => number;
  /** The platform's network state; default navigator.onLine (true when there is no navigator). */
  online?: () => boolean;
  /** Where `online`/`offline` events arrive; default window. */
  events?: EventSource | null;
  setTimer?: (fn: () => void, ms: number) => Timer;
  clearTimer?: (timer: Timer) => void;
  probeTimeoutMs?: number;
}

export function createConnectivity(options: ConnectivityOptions): Connectivity {
  const now = options.now ?? Date.now;
  const platformOnline = options.online ?? (() => (typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean' ? true : navigator.onLine));
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((t) => clearTimeout(t));
  const events = options.events === undefined ? (typeof window === 'undefined' ? null : window) : options.events;
  const listeners = new Set<(state: ConnectivitySnapshot) => void>();
  let service: ConnectionState['service'] = 'unknown';
  let reachableAt = 0;
  let reason: FallbackReason | null = null;
  let failures = 0;
  let timer: Timer | null = null;
  let retryAt: number | null = null;
  let disposed = false;

  const snapshot = (): ConnectivitySnapshot => {
    const online = platformOnline();
    const fresh = service === 'reachable' && now() - reachableAt > REACHABLE_FOR_MS ? 'unknown' : service;
    return { online, service: online ? fresh : 'unreachable', reason: online ? reason : 'offline', retryAt };
  };
  const emit = () => { const state = snapshot(); for (const fn of listeners) { try { fn(state); } catch { /* a listener's own error */ } } };
  const schedule = () => {
    if (timer) clearTimer(timer);
    const wait = BACKOFF_MS[Math.min(failures - 1, BACKOFF_MS.length - 1)] ?? BACKOFF_MS[0];
    retryAt = now() + wait;
    timer = setTimer(() => { timer = null; retryAt = null; void probe(); }, wait);
  };
  const markReachable = () => {
    if (timer) { clearTimer(timer); timer = null; }
    const changed = service !== 'reachable';
    service = 'reachable'; reachableAt = now(); reason = null; failures = 0; retryAt = null;
    if (changed) emit();
  };
  const markUnreachable = (why: FallbackReason) => {
    service = 'unreachable'; reason = why; failures += 1;
    if (!disposed) schedule();
    emit();
  };

  const probe = async (): Promise<ConnectivitySnapshot> => {
    if (disposed) return snapshot();
    const base = parseProcessingEndpoint(options.endpoint());
    if (!base) { service = 'unknown'; return snapshot(); }
    if (!platformOnline()) { markUnreachable('offline'); return snapshot(); }
    try {
      const response = await (options.fetch ?? fetch)(base + HEALTH_PATH, {
        method: 'GET', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
        signal: AbortSignal.timeout(options.probeTimeoutMs ?? PROBE_TIMEOUT_MS),
      });
      if (response.ok) markReachable(); else markUnreachable(response.status === 401 || response.status === 403 ? 'refused' : 'error');
    } catch (error) {
      markUnreachable((error as { name?: string } | null)?.name === 'TimeoutError' ? 'timeout' : 'offline');
    }
    return snapshot();
  };

  const wentOnline = () => { failures = 0; void probe(); };
  const wentOffline = () => markUnreachable('offline');
  events?.addEventListener('online', wentOnline);
  events?.addEventListener('offline', wentOffline);

  return {
    snapshot, probe,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    // A refusal is about one photo (too large, not readable) and a switch-off is the person's: neither says the service
    // is down, so neither stops the next photo from going.
    // A refusal (no runs left included) says nothing about the connection: the next photo may still go.
    reportFailure(why) { if (why !== 'refused' && why !== 'switched-off' && why !== 'no-runs') markUnreachable(why); },
    reportSuccess() { markReachable(); },
    dispose() {
      disposed = true;
      if (timer) clearTimer(timer);
      events?.removeEventListener('online', wentOnline);
      events?.removeEventListener('offline', wentOffline);
      listeners.clear();
    },
  };
}

/** Sort a failed cloud attempt into a fallback reason (a refusal is any 4xx answer; 5xx and the rest are errors). */
export function failureReason(error: unknown, online = true): FallbackReason {
  if (!online) return 'offline';
  const e = error as { name?: string; status?: number | null; message?: string } | null;
  if (e?.name === 'TimeoutError') return 'timeout';
  // 402: the person's cloud runs are used up (or the ticket is): the photo is done here, and Jobs says why.
  if (e?.status === 402) return 'no-runs';
  if (typeof e?.status === 'number') return e.status >= 400 && e.status < 500 ? 'refused' : 'error';
  if (e?.name === 'TypeError' || e?.message === 'Could not reach the service.') return 'offline';
  return 'error';
}

let shared: { endpoint: string | null; connectivity: Connectivity } | null = null;

/** The one connectivity for this window, following the Settings address (re-made when the address changes). */
export function sharedConnectivity(endpoint: () => string | null): Connectivity {
  const now = endpoint();
  if (!shared || shared.endpoint !== now) {
    shared?.connectivity.dispose();
    shared = { endpoint: now, connectivity: createConnectivity({ endpoint }) };
  }
  return shared.connectivity;
}
