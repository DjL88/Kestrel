/**
 * The whole-photo tone pass of a V3 render, split across helper threads (toneWorker.ts).
 *
 * `applyToneRgb16` changes each pixel on its own, from that pixel alone, so the samples can be cut into whole-pixel
 * bands, toned apart with the same code and put back: the result is the same, sample for sample, as one pass
 * (tonePool.test.ts). The calling thread tones one band itself while the helpers tone the others. A band whose helper
 * fails or is missing is toned here instead, so a render never fails because of a helper.
 */
import { applyToneRgb16 } from '../../core/master16';
import type { PhotoEdit } from '../../core/photoEdits';

/** Below this many pixels a split costs more than it saves (proxies, small previews). */
export const SPLIT_MIN_PIXELS = 400_000;
/** At most this many helpers per edit lane, whatever the machine. */
export const MAX_HELPERS = 3;
/** Edit lanes (editWorker.ts instances) that each make a pool: the spare cores are shared between them. */
export const EDIT_LANES = 2;
/** A band whose helper has not answered by then is toned on the calling thread, and that helper is let go. */
export const BAND_TIMEOUT_MS = 8_000;

/**
 * Helpers for one edit lane on a machine with `cores` logical cores. The page and the two edit lanes keep a core each;
 * what is left is shared between the two lanes, at most MAX_HELPERS each: 2 cores none, 4 cores one, 8 or more three.
 */
export function tonePoolSize(cores: number | undefined): number {
  const n = Number.isFinite(cores) && (cores as number) > 0 ? Math.floor(cores as number) : 1;
  return Math.max(0, Math.min(MAX_HELPERS, Math.floor((n - EDIT_LANES) / EDIT_LANES)));
}

/** Whole-pixel bands [start, end) in pixels, as even as can be, for `parts` workers over `pixels` pixels. */
export function toneBands(pixels: number, parts: number): [number, number][] {
  const count = Math.max(1, Math.min(Math.floor(parts), pixels));
  const out: [number, number][] = [];
  for (let i = 0; i < count; i += 1) {
    const start = Math.floor((pixels * i) / count);
    const end = Math.floor((pixels * (i + 1)) / count);
    if (end > start) out.push([start, end]);
  }
  return out;
}

export interface ToneHelper {
  postMessage(message: ToneRequest, transfer: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<ToneReply>) => void): void;
  addEventListener(type: 'error' | 'messageerror', listener: (event: Event) => void): void;
  terminate(): void;
}

export interface ToneRequest { job: number; buffer: ArrayBuffer; edit: PhotoEdit }
export type ToneReply = { job: number; buffer: ArrayBuffer } | { job: number; error: string };

export class TonePool {
  private helpers: (ToneHelper | null)[] | null = null;
  private waiting = new Map<number, { at: number; resolve: (buffer: ArrayBuffer | null) => void }>();
  private nextJob = 0;

  constructor(private readonly size: number, private readonly create: () => ToneHelper, private readonly timeoutMs = BAND_TIMEOUT_MS) {}

  /** Let a helper go: its waiting bands, and every later one it would have had, are toned on the calling thread. */
  private drop(at: number) {
    const helper = this.helpers?.[at];
    if (!helper || !this.helpers) return;
    this.helpers[at] = null;
    try { helper.terminate(); } catch { /* already gone */ }
    for (const [job, waiting] of this.waiting) {
      if (waiting.at !== at) continue;
      this.waiting.delete(job);
      waiting.resolve(null);
    }
  }

  private start(): (ToneHelper | null)[] {
    if (this.helpers) return this.helpers;
    this.helpers = [];
    for (let i = 0; i < this.size; i += 1) {
      try {
        const helper = this.create();
        const at = i;
        helper.addEventListener('message', (event: MessageEvent<ToneReply>) => {
          const reply = event.data;
          const waiting = this.waiting.get(reply.job);
          if (!waiting) return;
          this.waiting.delete(reply.job);
          waiting.resolve('buffer' in reply ? reply.buffer : null);
        });
        // A helper that breaks, or whose reply cannot be read, is let go; its bands are toned on the calling thread.
        helper.addEventListener('error', () => this.drop(at));
        helper.addEventListener('messageerror', () => this.drop(at));
        this.helpers.push(helper);
      } catch {
        this.helpers.push(null);
      }
    }
    return this.helpers;
  }

  /** Tone `data` (whole RGB pixels) with `edit`, in place, on every spare core. Same samples as `applyToneRgb16`. */
  async tone(data: Uint16Array, edit: PhotoEdit): Promise<void> {
    const pixels = Math.floor(data.length / 3);
    const live = pixels >= SPLIT_MIN_PIXELS
      ? this.start().flatMap((helper, at) => (helper ? [{ helper, at }] : []))
      : [];
    if (live.length === 0) { applyToneRgb16(data, edit); return; }
    const [own, ...rest] = toneBands(pixels, live.length + 1);
    // Each helper gets a copy of its band (handed over, not shared) and hands it back toned. A helper that never
    // answers cannot hold the render, and the lane's queue behind it, for ever: after timeoutMs its band is toned here.
    const sent = rest.map(([start, end], i) => {
      const { helper, at } = live[i];
      const band = data.slice(start * 3, end * 3);
      const job = (this.nextJob += 1);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const back = new Promise<ArrayBuffer | null>((resolve) => {
        this.waiting.set(job, { at, resolve: (buffer) => { if (timer !== undefined) clearTimeout(timer); resolve(buffer); } });
      });
      timer = setTimeout(() => { if (this.waiting.has(job)) this.drop(at); }, this.timeoutMs);
      try {
        helper.postMessage({ job, buffer: band.buffer as ArrayBuffer, edit }, [band.buffer as ArrayBuffer]);
      } catch {
        clearTimeout(timer);
        this.waiting.delete(job);
        return { start, end, back: Promise.resolve(null) };
      }
      return { start, end, back };
    });
    applyToneRgb16(data.subarray(own[0] * 3, own[1] * 3), edit);
    for (const { start, end, back } of sent) {
      const buffer = await back;
      const toned = buffer ? new Uint16Array(buffer) : null;
      if (toned && toned.length === (end - start) * 3) data.set(toned, start * 3);
      else applyToneRgb16(data.subarray(start * 3, end * 3), edit);
    }
  }
}
