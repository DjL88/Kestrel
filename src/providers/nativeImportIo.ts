import { hasNativeRaw } from './desktopShell';

/**
 * Import reads done by the desktop app itself, one call for many small things (src-tauri/src/import_io.rs). Importing a
 * 2,000-RAW folder used to cross the bridge tens of thousands of times: a `stat` per photo while looking through the
 * folder, and a seek and a read per MiB to fingerprint each original. Each function here returns null when the app
 * can't answer (a browser, a phone, an older desktop build or an error), so the caller falls back to the page's own
 * reads: slower, never a different answer.
 */
export interface NativePhotoStat { size: number; modifiedMs: number }

/** Paths per call: one call covers a 2,000-photo folder, and the app refuses more than 20,000. */
export const STAT_BATCH = 5_000;

async function call<T>(command: string, args: Record<string, unknown>): Promise<T | null> {
  if (!hasNativeRaw()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<T>(command, args);
  } catch {
    return null;
  }
}

/** Size and modified time of each path, in order (null for one that is not a readable, granted file); null if unavailable. */
export async function nativePhotoStats(paths: readonly string[]): Promise<Array<NativePhotoStat | null> | null> {
  const out: Array<NativePhotoStat | null> = [];
  for (let at = 0; at < paths.length; at += STAT_BATCH) {
    const batch = paths.slice(at, at + STAT_BATCH);
    const answer = await call<Array<NativePhotoStat | null>>('photo_stats', { paths: batch });
    if (!answer || answer.length !== batch.length) return null;
    out.push(...answer);
  }
  return out;
}

/**
 * Whole-file reads one after another. The owner's photos are on a spinning USB disk (about 34 MB/s read whole): several
 * whole-file reads at once make its head seek between files and every read slower. So whole files are read by one
 * reader in turn, while the lanes of an import still decode and encode previews on several cores at once.
 */
export const WHOLE_FILE_READ_LIMIT_MS = 60_000;

/**
 * A missing native reply must not poison the entire queue. If the actual read is still in flight after its deadline,
 * fail the queued reads promptly rather than starting more potentially enormous reads beside it. The next request after
 * the original operation settles can read normally again. A timeout cannot cancel the native OS read.
 */
export function createWholeFileReadQueue(readLimitMs = WHOLE_FILE_READ_LIMIT_MS) {
  let tail: Promise<unknown> = Promise.resolve();
  let quarantined = false;
  return function readInTurn<T>(read: () => Promise<T>): Promise<T> {
    const turn = tail.then(async () => {
      if (quarantined) throw new Error('Original read timed out; waiting for the drive to respond.');
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const work = Promise.resolve().then(read);
      const settled = () => { if (timedOut) quarantined = false; };
      void work.then(settled, settled);
      try {
        return await Promise.race([work, new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            quarantined = true;
            reject(new Error('Original read timed out.'));
          }, readLimitMs);
        })]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    });
    tail = turn.catch(() => undefined);
    return turn;
  };
}

export const oneWholeFileReadAtATime = createWholeFileReadQueue();

/** Clock readings (ms) around one whole-file read: when it was asked for, when its turn came, and when it finished. */
export interface WholeFileReadTiming { askedAt: number; turnAt: number; doneAt: number }

const clockNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * A whole-file read in its turn, with the time spent waiting for the turn (other photos' reads ahead of it) kept apart
 * from the read itself, so neither is mistaken for the other. `clock` is for tests.
 */
export async function timedWholeFileRead<T>(read: () => Promise<T>, clock: () => number = clockNow): Promise<{ value: T; timing: WholeFileReadTiming }> {
  const askedAt = clock();
  let turnAt = askedAt;
  let doneAt = askedAt;
  const value = await oneWholeFileReadAtATime(async () => {
    turnAt = clock();
    try { return await read(); } finally { doneAt = clock(); }
  });
  return { value, timing: { askedAt, turnAt, doneAt } };
}

type FingerprintAnswer = { sha256: string; size: number } | null;

/**
 * The fingerprint from an answer by the app, or null when the answer is missing or does not fit. `onTimed` hears the
 * read's timing only when a usable answer came back: a fallback to the page's own hash is not the app's read.
 */
export async function fingerprintInTurn(ask: () => Promise<FingerprintAnswer>, size: number | undefined,
  onTimed?: (timing: WholeFileReadTiming) => void, clock: () => number = clockNow): Promise<string | null> {
  const result = await timedWholeFileRead(ask, clock).catch(() => null);
  if (!result) return null;
  const { value: answer, timing } = result;
  if (!answer || typeof answer.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(answer.sha256) || (size !== undefined && answer.size !== size)) return null;
  try { onTimed?.(timing); } catch { /* timing never changes the answer */ }
  return answer.sha256;
}

/**
 * The original's SHA-256 (lower-case hex), read once by the app; null when the app can't, so the caller reads it itself.
 * `onTimed` (optional) hears how long it waited for its turn and how long the app's read took, when it answered.
 */
export async function nativeFingerprint(path: string, size?: number, onTimed?: (timing: WholeFileReadTiming) => void): Promise<string | null> {
  return fingerprintInTurn(() => call<{ sha256: string; size: number }>('photo_fingerprint', { path, size: size ?? null }), size, onTimed);
}
