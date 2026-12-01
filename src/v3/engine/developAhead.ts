/**
 * The half-size develop the background pipeline made ahead for a RAW pick (pipeline.ts `develop` stage), handed to the
 * edit instead of developing the same file again. Pure (the pipeline is passed in), unit-tested in developAhead.test.ts.
 *
 * Before this, nothing took the pipeline's develop (`takeDevelop` had no caller): every RAW pick was half-developed
 * twice on the one WebAssembly decoder, about 25 s each for a 45 MP Z 8 frame in Chromium on 4 cores, and the second
 * develop queued behind the first. That cost landed on Edit (Exact after 50 s instead of 27 s) or on the 100% detail
 * develop that followed it (85 s instead of 62 s), whichever came second (measured 1 Dec 2026, npm run bench:v3).
 *
 * The decoder runs one file at a time, so waiting for the pipeline's develop never costs more than queueing a second
 * one behind it. Same call, same file: the same pixels.
 */
import type { V3StageState } from '../contract';
import type { HalfDeveloped } from './rawSource';

export interface DevelopAheadSource {
  /** Is this photo in the pipeline at all (added and not removed)? */
  has(id: string): boolean;
  /** The pipeline's develop stage for this photo. */
  state(id: string): V3StageState;
  /** The develop, handed over once (the pipeline lets it go). */
  take(id: string): unknown | null;
  /** Call `wake` at the next change to this photo's pipeline state; returns a way to stop listening. */
  onChange(id: string, wake: () => void): () => void;
}

export interface DevelopAheadLimits {
  /** How long to wait for a develop the pipeline has not started yet (it may be held, e.g. while a slider is dragged). */
  startWaitMs: number;
  /** The longest wait in all (the develop's own time limit). */
  maxWaitMs: number;
}

/** Is this a half develop in the decoder's layout ({ picture, fullSize }), with a picture still held (not transferred)? */
export function isHalfDeveloped(value: unknown): value is HalfDeveloped {
  if (!value || typeof value !== 'object') return false;
  const picture = (value as { picture?: unknown }).picture;
  return picture instanceof ArrayBuffer && picture.byteLength > 8;
}

/**
 * The pipeline's half develop of `id`, waiting for one that is running (or about to start); null when there is none to
 * take, so the edit develops the file itself as before.
 */
export async function takeDevelopedAhead(id: string, source: DevelopAheadSource, limits: DevelopAheadLimits, now: () => number = Date.now): Promise<HalfDeveloped | null> {
  if (!source.has(id)) return null;
  const started = now();
  for (;;) {
    const state = source.state(id);
    const waited = now() - started;
    const pending = state === 'running' || (state === 'waiting' && waited < limits.startWaitMs);
    if (!pending || waited >= limits.maxWaitMs) break;
    const limit = state === 'running' ? limits.maxWaitMs - waited : Math.min(limits.maxWaitMs, limits.startWaitMs) - waited;
    await new Promise<void>((resolve) => {
      let stop = () => {};
      const timer = setTimeout(() => { stop(); resolve(); }, Math.max(0, limit));
      stop = source.onChange(id, () => { clearTimeout(timer); stop(); resolve(); });
    });
  }
  const taken = source.take(id);
  return isHalfDeveloped(taken) ? taken : null;
}
