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
/** At most this many helpers, whatever the machine: the two edit lanes and the page need cores too. */
export const MAX_HELPERS = 3;

/** Helpers for a machine with `cores` logical cores: one fewer than the cores, at most MAX_HELPERS, at least none. */
export function tonePoolSize(cores: number | undefined): number {
  const n = Number.isFinite(cores) && (cores as number) > 0 ? Math.floor(cores as number) : 1;
  return Math.max(0, Math.min(MAX_HELPERS, n - 1));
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
  addEventListener(type: 'error', listener: (event: Event) => void): void;
  terminate(): void;
}

export interface ToneRequest { job: number; buffer: ArrayBuffer; edit: PhotoEdit }
export type ToneReply = { job: number; buffer: ArrayBuffer } | { job: number; error: string };

export class TonePool {
  private helpers: (ToneHelper | null)[] | null = null;
  private waiting = new Map<number, { resolve: (buffer: ArrayBuffer | null) => void }>();
  private nextJob = 0;

  constructor(private readonly size: number, private readonly create: () => ToneHelper) {}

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
        // A helper that breaks is let go; its bands, and every later one, are toned on the calling thread.
        helper.addEventListener('error', () => {
          if (this.helpers) this.helpers[at] = null;
          try { helper.terminate(); } catch { /* already gone */ }
          for (const [job, waiting] of this.waiting) { this.waiting.delete(job); waiting.resolve(null); }
        });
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
    const helpers = pixels >= SPLIT_MIN_PIXELS ? this.start().filter((h): h is ToneHelper => h !== null) : [];
    if (helpers.length === 0) { applyToneRgb16(data, edit); return; }
    const [own, ...rest] = toneBands(pixels, helpers.length + 1);
    // Each helper gets a copy of its band (handed over, not shared) and hands it back toned.
    const sent = rest.map(([start, end], i) => {
      const band = data.slice(start * 3, end * 3);
      const job = (this.nextJob += 1);
      const back = new Promise<ArrayBuffer | null>((resolve) => this.waiting.set(job, { resolve }));
      try {
        helpers[i].postMessage({ job, buffer: band.buffer as ArrayBuffer, edit }, [band.buffer as ArrayBuffer]);
      } catch {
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
