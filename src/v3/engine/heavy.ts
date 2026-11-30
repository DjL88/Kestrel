/**
 * The one-at-a-time lock for full-size pictures, with priorities (pure; heavy.test.ts).
 *
 * A full develop of a 45 MP RAW needs several hundred megabytes and, in a browser, one to four minutes of one core. Only
 * one runs at a time. Before 30 Nov the lock was first come, first served, so a person zooming in to check feathers
 * waited behind every queued "Editing your best" photo and the export behind that (the owner's "Refining detail · 0%").
 * Now the work the person is looking at goes first:
 *
 *   detail (100% on the photo on screen)  >  export  >  edit (editing your best)  >  prepare (full detail made ahead)
 *
 * Within a class, first come first served. Work already running is never cut short by the lock itself; the engine may
 * ask a running develop to yield (`yieldable`), which it does only for background edits and work made ahead.
 */

export type HeavyClass = 'detail' | 'export' | 'edit' | 'prepare';

const RANK: Record<HeavyClass, number> = { detail: 0, export: 1, edit: 2, prepare: 3 };

/** Lower runs first. */
export const rankOf = (cls: HeavyClass) => RANK[cls];

interface Ticket {
  cls: HeavyClass;
  seq: number;
  grant: (release: () => void) => void;
  cancelled: boolean;
}

export interface HeavyHold {
  /** Resolves with the release once the lock is this hold's. */
  granted: Promise<() => void>;
  /** Move a waiting hold up (or down) the line; no effect once granted. */
  raise(cls: HeavyClass): void;
  /** Leave the line before being granted (a granted hold is released with its release instead). */
  cancel(): void;
}

export class HeavyLock {
  private readonly waiting: Ticket[] = [];
  private holder: { cls: HeavyClass } | null = null;
  private seq = 0;

  constructor(private readonly onChange: () => void = () => undefined) {}

  /** The class of the work holding the lock now, or null when it is free. */
  get running(): HeavyClass | null { return this.holder?.cls ?? null; }

  /** Whether work of this class is waiting (not yet running). */
  isWaiting(cls: HeavyClass): boolean { return this.waiting.some((t) => !t.cancelled && t.cls === cls); }

  /** The best class waiting, or null. */
  get firstWaiting(): HeavyClass | null {
    const next = this.pick();
    return next ? next.cls : null;
  }

  /** Take the lock for this class and keep it until the returned release is called. */
  hold(cls: HeavyClass): HeavyHold {
    let ticket!: Ticket;
    const granted = new Promise<() => void>((resolve) => {
      ticket = { cls, seq: (this.seq += 1), grant: resolve, cancelled: false };
    });
    this.waiting.push(ticket);
    this.onChange();
    queueMicrotask(() => this.next());
    return {
      granted,
      raise: (to) => { if (this.waiting.includes(ticket)) { ticket.cls = to; this.onChange(); } },
      cancel: () => {
        const at = this.waiting.indexOf(ticket);
        if (at >= 0) { this.waiting.splice(at, 1); ticket.cancelled = true; this.onChange(); }
      },
    };
  }

  /** Run `work` under the lock for this class; the lock is let go when it settles. */
  async run<T>(cls: HeavyClass, work: () => Promise<T>, onWaiting?: (waiting: boolean) => void): Promise<T> {
    const held = this.hold(cls);
    onWaiting?.(true);
    const release = await held.granted;
    onWaiting?.(false);
    try {
      return await work();
    } finally {
      release();
    }
  }

  private pick(): Ticket | null {
    let best: Ticket | null = null;
    for (const t of this.waiting) {
      if (t.cancelled) continue;
      if (!best || RANK[t.cls] < RANK[best.cls] || (RANK[t.cls] === RANK[best.cls] && t.seq < best.seq)) best = t;
    }
    return best;
  }

  private next() {
    if (this.holder) return;
    const ticket = this.pick();
    if (!ticket) return;
    this.waiting.splice(this.waiting.indexOf(ticket), 1);
    const holder = { cls: ticket.cls };
    this.holder = holder;
    let released = false;
    this.onChange();
    ticket.grant(() => {
      if (released) return;
      released = true;
      if (this.holder === holder) this.holder = null;
      this.onChange();
      this.next();
    });
  }
}

/**
 * How long a full develop may run before it is given up (the edit then shows the camera's embedded preview, said
 * plainly; an export or full detail says it could not be made). The desktop app's native develop of a 45 MP frame
 * takes about 6–8 s; the browser's single-threaded WebAssembly takes one to four minutes on a laptop, longer for larger
 * files, so the browser's limit grows with the file: 240 s up to 40 MB, then in proportion, at most 10 minutes.
 */
export function developTimeoutMs(fileBytes: number, native: boolean): number {
  if (native) return 120_000;
  const mb = Number.isFinite(fileBytes) && fileBytes > 0 ? fileBytes / (1024 * 1024) : 0;
  return Math.round(Math.min(600_000, Math.max(240_000, 240_000 * (mb / 40))));
}
