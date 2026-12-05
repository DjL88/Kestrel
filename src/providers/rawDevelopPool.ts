/**
 * A small pool of RAW decoder workers (rawWasmWorker.ts) for rawWasm.ts, unit-tested in rawDevelopPool.test.ts.
 *
 * Each worker develops one file at a time, so `size` files develop side by side, each on its own core. A request goes to
 * an idle worker, else waits in arrival order for the first one free. The size can change at any time (`resize`): a
 * running develop is never stopped; a worker above the new size is let go once it is idle. With size 1 this is exactly
 * the one-at-a-time queue the decoder had before.
 *
 * A worker that dies (out of memory) fails only its own file and is replaced on the next request. A develop that runs
 * past its time limit stops only its own worker, so the files on the other workers carry on.
 *
 * Background requests (`AskOptions.background`, V3's pipeline running ahead) have one worker of their own, one at a time.
 *
 * Every worker runs the same WebAssembly module on its own file, so a picture is the same whichever worker made it.
 */

export interface DecoderWorker {
  postMessage(message: unknown, transfer: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
}

export interface PoolReply { id: number; type: string; message?: string }

export interface AskOptions {
  /** Time allowed once a worker starts this request; time spent waiting for a free worker does not count. */
  timeoutMs?: number;
  /**
   * Work that runs ahead of the person (V3's pipeline, the import lane): it runs on one worker of its own, one request at
   * a time, never on the pool's workers. So the photo on screen, an edit or an export never waits behind it, and it
   * never takes more than one core and one develop's memory (V3's budget sets that aside while the import lane works).
   */
  background?: boolean;
  /**
   * Who is waiting: 'view' (the photo on screen) is handed the next free worker ahead of earlier 'normal' and 'export'
   * requests; 'export' and 'normal' keep arrival order between themselves. Ahead is not forever: after `VIEW_STREAK`
   * view requests in a row while an older one waits, the oldest waiter goes next, so exports are slowed, never starved.
   */
  priority?: 'view' | 'normal' | 'export';
}

/** View requests served in a row ahead of an older waiting request before the older one is served (no starvation). */
export const VIEW_STREAK = 3;

export interface PoolErrors {
  /** The worker died (for example, out of memory). */
  died: () => Error;
  /** The request ran past its time limit and its worker was stopped. */
  timedOut: () => Error;
}

interface Slot {
  worker: DecoderWorker | null;
  /** The request on this worker now (one at a time). */
  busy: { id: number; resolve: (reply: PoolReply) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> | null } | null;
}

interface Waiter { run: (slot: Slot) => void; background: boolean; view: boolean }

export class RawDevelopPool {
  private slots: Slot[] = [];
  /** The one worker for background requests (never one of `slots`). */
  private readonly background: Slot = { worker: null, busy: null };
  private waiters: Waiter[] = [];
  private size: number;
  private nextId = 0;
  /** View requests served in a row while an older, non-view request waited. */
  private viewStreak = 0;

  constructor(private readonly create: () => DecoderWorker, private readonly errors: PoolErrors, size = 1) {
    this.size = RawDevelopPool.count(size);
  }

  private static count(size: number): number {
    return Number.isFinite(size) && size >= 1 ? Math.floor(size) : 1;
  }

  /** Workers allowed side by side from now on. Never stops a running develop. */
  resize(size: number): void {
    this.size = RawDevelopPool.count(size);
    this.trim();
    this.serve();
  }

  /** Workers allowed side by side. */
  capacity(): number { return this.size; }
  /** Requests running now. */
  running(): number { return this.slots.filter((slot) => slot.busy).length + (this.background.busy ? 1 : 0); }
  /** Requests waiting for a free worker. */
  waiting(): number { return this.waiters.length; }

  /** Send one request to the first free worker; its reply, or a rejection (the reply's own error, a death, a timeout). */
  ask(message: Record<string, unknown>, transfer: Transferable[], options: AskOptions = {}): Promise<PoolReply> {
    return new Promise<PoolReply>((resolve, reject) => {
      this.waiters.push({
        background: options.background === true,
        view: options.priority === 'view',
        run: (slot) => {
          const id = (this.nextId += 1);
          const limit = options.timeoutMs;
          const timer = limit !== undefined && Number.isFinite(limit) && limit > 0
            ? setTimeout(() => { if (slot.busy?.id === id) this.stop(slot, this.errors.timedOut()); }, limit)
            : null;
          slot.busy = { id, resolve, reject, timer };
          try {
            this.workerOf(slot).postMessage({ ...message, id }, transfer);
          } catch (error) {
            this.finish(slot);
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        },
      });
      this.serve();
    });
  }

  private workerOf(slot: Slot): DecoderWorker {
    if (slot.worker) return slot.worker;
    const worker = this.create();
    worker.onmessage = (event: MessageEvent) => {
      const reply = event.data as PoolReply;
      const busy = slot.busy;
      if (slot.worker !== worker || !busy || busy.id !== reply.id) return;
      this.finish(slot);
      if (reply.type === 'error') busy.reject(new Error(reply.message ?? 'This RAW file could not be read.'));
      else busy.resolve(reply);
    };
    worker.onerror = (event: Event) => {
      // The worker itself died: fail its own request and start afresh on the next one.
      event.preventDefault?.();
      if (slot.worker === worker) this.stop(slot, this.errors.died());
    };
    slot.worker = worker;
    return worker;
  }

  /** The request on this slot is answered: the slot is free for the next waiter. */
  private finish(slot: Slot): void {
    if (slot.busy?.timer) clearTimeout(slot.busy.timer);
    slot.busy = null;
    this.trim();
    queueMicrotask(() => this.serve());
  }

  /** Stop this slot's worker: its request is rejected with `error`, and the slot gets a fresh worker next time. */
  private stop(slot: Slot, error: Error): void {
    const busy = slot.busy;
    const worker = slot.worker;
    slot.worker = null;
    try { worker?.terminate(); } catch { /* already gone */ }
    this.finish(slot);
    busy?.reject(error);
  }

  /** Let idle workers above the size go. */
  private trim(): void {
    for (let at = this.slots.length - 1; at >= 0 && this.slots.length > this.size; at -= 1) {
      const slot = this.slots[at];
      if (slot.busy) continue;
      try { slot.worker?.terminate(); } catch { /* already gone */ }
      this.slots.splice(at, 1);
    }
  }

  /** Hand waiting requests to free workers, making new ones up to the size; background requests to their own worker. */
  private serve(): void {
    for (;;) {
      const first = this.waiters.findIndex((waiter) => !waiter.background);
      if (first < 0) break;
      const view = this.waiters.findIndex((waiter) => !waiter.background && waiter.view);
      const at = view > first && this.viewStreak < VIEW_STREAK ? view : first;
      let slot = this.slots.find((candidate) => !candidate.busy && candidate.worker) ?? this.slots.find((candidate) => !candidate.busy);
      if (!slot && this.slots.length < this.size) { slot = { worker: null, busy: null }; this.slots.push(slot); }
      if (!slot) break;
      const [waiter] = this.waiters.splice(at, 1);
      this.viewStreak = at > first ? this.viewStreak + 1 : 0;
      waiter.run(slot);
    }
    if (!this.background.busy) {
      const at = this.waiters.findIndex((waiter) => waiter.background);
      if (at >= 0) {
        const [waiter] = this.waiters.splice(at, 1);
        waiter.run(this.background);
      }
    }
  }
}
