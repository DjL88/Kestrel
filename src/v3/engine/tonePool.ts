/**
 * The whole-photo tone pass of a V3 render, split across helper threads (toneWorker.ts).
 *
 * `applyToneRgb16` changes each pixel on its own, from that pixel alone, so the samples can be cut into whole-pixel
 * bands, toned apart with the same code and put back: the result is the same, sample for sample, as one pass
 * (tonePool.test.ts). The calling thread tones one band itself while the helpers tone the others. A band whose helper
 * fails or is missing is toned here instead, so a render never fails because of a helper.
 */
import { coreBudget, EDIT_LANES, MAX_TONE_HELPERS, toneHelpersFor } from '../../core/v3LaneBudget';
import { applyToneRgb16 } from '../../core/master16';
import type { PhotoEdit } from '../../core/photoEdits';

export { EDIT_LANES };

/** Below this many pixels a split costs more than it saves (proxies, small previews). */
export const SPLIT_MIN_PIXELS = 400_000;
/** At most this many helpers per edit lane, whatever the machine (the core budget's own limit). */
export const MAX_HELPERS = MAX_TONE_HELPERS;
/** A band whose helper has not answered by then is toned on the calling thread, and that helper is let go. */
export const BAND_TIMEOUT_MS = 8_000;

/**
 * Helpers for the rendering (foreground) edit lane on a machine with `cores` logical cores while the person edits and
 * nothing imports or exports: the core budget's foreground share (src/core/v3LaneBudget.ts) less the two edit lanes, at
 * most MAX_HELPERS. Only a starting size: the engine sends each lane its own number from the live budget before any job
 * (`resize`), so an import or an export beside the edit takes its share.
 */
export function tonePoolSize(cores: number | undefined): number {
  return toneHelpersFor(coreBudget({ cores, activity: { importing: false, editing: true, exporting: false } }), 'foreground', false);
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
  private size: number;
  private wanted: number;

  constructor(size: number, private readonly create: () => ToneHelper, private readonly timeoutMs = BAND_TIMEOUT_MS) {
    this.size = this.wanted = TonePool.count(size);
  }

  private static count(size: number): number { return Number.isFinite(size) && size > 0 ? Math.floor(size) : 0; }

  /**
   * Use `size` helpers from the next tone pass on (the core budget changed). A pass under way keeps its helpers, so no
   * running work is stopped; at the start of the next pass helpers beyond the new size are let go, and new ones made.
   */
  resize(size: number): void { this.wanted = TonePool.count(size); }

  /** At a pass boundary (no band out): take the size asked for by `resize`. A helper let go after failing stays gone. */
  private applySize() {
    if (this.wanted === this.size || this.waiting.size > 0) return;
    if (this.helpers) {
      while (this.helpers.length > this.wanted) {
        const helper = this.helpers.pop();
        try { helper?.terminate(); } catch { /* already gone */ }
      }
      for (let at = this.helpers.length; at < this.wanted; at += 1) this.helpers.push(this.make(at));
    }
    this.size = this.wanted;
  }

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

  private make(at: number): ToneHelper | null {
    try {
      const helper = this.create();
      helper.addEventListener('message', (event: MessageEvent<ToneReply>) => {
        const reply = event.data;
        const waiting = this.waiting.get(reply.job);
        if (!waiting) return;
        this.waiting.delete(reply.job);
        waiting.resolve('buffer' in reply ? reply.buffer : null);
      });
      // A helper that breaks, or whose reply cannot be read, is let go; its bands are toned on the calling thread.
      const lose = () => { if (this.helpers?.[at] === helper) this.drop(at); };
      helper.addEventListener('error', lose);
      helper.addEventListener('messageerror', lose);
      return helper;
    } catch {
      return null;
    }
  }

  private start(): (ToneHelper | null)[] {
    if (this.helpers) return this.helpers;
    this.helpers = [];
    for (let at = 0; at < this.size; at += 1) this.helpers.push(this.make(at));
    return this.helpers;
  }

  /** Tone `data` (whole RGB pixels) with `edit`, in place, on every spare core. Same samples as `applyToneRgb16`. */
  async tone(data: Uint16Array, edit: PhotoEdit): Promise<void> {
    this.applySize();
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
