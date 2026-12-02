/**
 * The app's side of paying for cloud work with cloud runs (src/core/runTicket.ts has the whole flow). Only while the
 * plans switch is on and the person is signed in (src/v3/ui/usePlan.ts sets the source); otherwise nothing here runs and
 * the processing service is reached exactly as before.
 *
 * - A ticket is reserved per stage for a chunk of photos (the batch about to go, at most CHUNK), so a 2,000-photo shoot
 *   asks the control plane a handful of times, not once per photo. Callers asking at the same moment share one reserve.
 * - Each photo takes a place on the current ticket; the subject models' four calls on one photo take one place.
 * - No runs (or the control plane refused, or cannot be reached): no ticket for a minute, and the photo is done on this
 *   device. Nothing is retried in a loop.
 * - A ticket is settled (the runs for photos not done come back) when it is replaced, when it runs out, and after a
 *   quiet minute. Anything left unsettled the control plane settles itself once the ticket expires.
 */
import type { CreditStage } from '../core/credits';
import { RUN_TICKET_TTL_MS } from '../core/runTicket';

/** The most photos one reservation covers from the app (a big shoot takes a few). */
export const CHUNK = 200;
/** After a refusal (no runs, not signed in, not set up, offline), the app does not ask again for this long. */
export const COOL_DOWN_MS = 60_000;
/** A ticket nobody has used for this long is settled. */
export const QUIET_MS = 60_000;
/** A ticket this close to its expiry is not handed out any more. */
const MARGIN_MS = 5 * 60_000;

export interface ReserveAnswer { header: string; expiresMs: number }
export interface RunTicketDeps {
  reserve(body: { key: string; stage: CreditStage; count: number; megapixels?: number }): Promise<ReserveAnswer>;
  settle(key: string): Promise<unknown>;
  now?: () => number;
  newKey?: () => string;
  /** Timers (tests replace them). */
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

export interface RunTicketSource {
  /**
   * The ticket header for one photo of `stage`, or null: no runs, or the control plane cannot be reached. `wanted` is how
   * many photos are about to go (sizes the next reservation).
   */
  ticketFor(stage: CreditStage, photo: string, wanted?: number, megapixels?: number): Promise<string | null>;
  /** The service said this ticket is used up (402): the next photo gets a new one. */
  spent(stage: CreditStage, header: string): void;
  /** True while a refusal is cooling down: the router keeps this stage on the device. */
  blocked(stage: CreditStage): boolean;
  /** Settle everything held (page hidden, sign-out). */
  settleAll(): Promise<void>;
}

interface Held { key: string; header: string; count: number; photos: Set<string>; expiresMs: number; megapixels: number | null }

const randomKey = () => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return 'r' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};

export function createRunTickets(deps: RunTicketDeps): RunTicketSource {
  const now = deps.now ?? Date.now;
  const newKey = deps.newKey ?? randomKey;
  const later = deps.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = deps.clearTimeout ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const held = new Map<CreditStage, Held>();
  const asking = new Map<CreditStage, Promise<Held | null>>();
  const refusedUntil = new Map<CreditStage, number>();
  let quiet: unknown = null;

  const settleOne = (h: Held | undefined) => {
    if (!h) return Promise.resolve();
    return deps.settle(h.key).then(() => undefined, () => undefined); // the control plane settles it at expiry anyway
  };
  const drop = (stage: CreditStage) => { const h = held.get(stage); held.delete(stage); return settleOne(h); };
  const touch = () => {
    if (quiet !== null) cancel(quiet);
    quiet = later(() => { quiet = null; void settleAll(); }, QUIET_MS);
  };
  const usable = (h: Held, megapixels: number | null): boolean =>
    h.photos.size < h.count && h.expiresMs - MARGIN_MS > now() && (megapixels === null || h.megapixels === null || megapixels <= h.megapixels);

  const reserve = (stage: CreditStage, wanted: number, megapixels: number | null): Promise<Held | null> => {
    const running = asking.get(stage);
    if (running) return running;
    const count = Math.max(1, Math.min(CHUNK, Math.floor(wanted) || 1));
    const key = newKey();
    const made = deps.reserve({ key, stage, count, ...(megapixels !== null ? { megapixels } : {}) }).then((answer) => {
      if (typeof answer?.header !== 'string' || !answer.header || !(answer.expiresMs > now()) || answer.expiresMs - now() > RUN_TICKET_TTL_MS + 60_000) return null;
      const h: Held = { key, header: answer.header, count, photos: new Set(), expiresMs: answer.expiresMs, megapixels };
      return h;
    }, () => null).then((h) => {
      asking.delete(stage);
      if (!h) { refusedUntil.set(stage, now() + COOL_DOWN_MS); return null; }
      void drop(stage);
      held.set(stage, h);
      return h;
    });
    asking.set(stage, made);
    return made;
  };

  async function settleAll() {
    if (quiet !== null) { cancel(quiet); quiet = null; }
    const all = [...held.keys()];
    await Promise.all(all.map((stage) => drop(stage)));
  }

  return {
    blocked: (stage) => (refusedUntil.get(stage) ?? 0) > now(),
    async ticketFor(stage, photo, wanted = 1, megapixels) {
      if ((refusedUntil.get(stage) ?? 0) > now()) return null;
      const mp = typeof megapixels === 'number' && Number.isFinite(megapixels) && megapixels > 0 ? Math.ceil(megapixels) : null;
      let h = held.get(stage);
      if (h && h.photos.has(photo) && h.expiresMs - MARGIN_MS > now()) { touch(); return h.header; }
      if (!h || !usable(h, mp)) {
        if (h && h.photos.size >= h.count) void drop(stage);
        h = (await reserve(stage, wanted, mp)) ?? undefined;
        if (!h) return null;
      }
      // Another caller may have filled it while this one waited: then this photo waits for the next reservation.
      if (!h.photos.has(photo) && h.photos.size >= h.count) {
        h = (await reserve(stage, wanted, mp)) ?? undefined;
        if (!h) return null;
      }
      h.photos.add(photo);
      touch();
      return h.header;
    },
    spent(stage, header) {
      const h = held.get(stage);
      if (h && h.header === header) void drop(stage);
    },
    settleAll,
  };
}

// ---------------------------------------------------------------- the one source of this window

let current: RunTicketSource | null = null;

/** Set by the plan hook while the plans switch is on and someone is signed in; null otherwise (the token path as before). */
export function setRunTicketSource(source: RunTicketSource | null): void {
  const was = current;
  current = source;
  if (was && was !== source) void was.settleAll();
}

export const runTicketSource = (): RunTicketSource | null => current;
