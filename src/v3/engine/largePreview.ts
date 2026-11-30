/**
 * The bigger camera preview Edit shows for a RAW that has not been developed yet: the camera's largest embedded JPEG,
 * shrunk to at most 2560 px in a measure worker (measureWorker.ts, a 'preview' job), instead of the 512 px tile.
 * It is still the camera's preview, never the sensor data, and Edit labels it "Camera preview, not RAW".
 *
 * Kept small in memory: one made at a time (the newest ask replaces a waiting one, so paging through photos never
 * queues dozens), and only the last few kept as object URLs; an older one is revoked and its photo goes back to the tile.
 */
import type { PreviewJob, PreviewReply } from './protocol';

export const LARGE_PREVIEW_EDGE = 2560;
export const LARGE_PREVIEWS_KEPT = 3;
const PREVIEW_TIMEOUT_MS = 60_000;

export interface LargePreviewDeps {
  make: (file: Blob) => Promise<Blob | null>;
  urlFor: (blob: Blob) => string;
  revoke: (url: string) => void;
  /** The photo's preview URL changed: a new one, or null once it has been let go. */
  onChange: (id: string, url: string | null) => void;
}

export interface LargePreviews {
  want(id: string, file: Blob): void;
  /** Let every preview go (the photos are being forgotten). */
  clear(): void;
}

export function createLargePreviews(deps: LargePreviewDeps, kept = LARGE_PREVIEWS_KEPT): LargePreviews {
  /** Oldest first. */
  const held: { id: string; url: string }[] = [];
  /** Asked for and found to have none: not asked again. */
  const without = new Set<string>();
  let making: string | null = null;
  let next: { id: string; file: Blob } | null = null;
  let generation = 0;

  const keep = (id: string, url: string) => {
    held.push({ id, url });
    deps.onChange(id, url);
    while (held.length > kept) {
      const old = held.shift() as { id: string; url: string };
      deps.revoke(old.url);
      deps.onChange(old.id, null);
    }
  };

  const start = (id: string, file: Blob) => {
    making = id;
    const mine = generation;
    void deps.make(file).catch(() => null).then((blob) => {
      if (mine !== generation) return;
      making = null;
      if (blob) keep(id, deps.urlFor(blob));
      else without.add(id);
      const queued = next;
      next = null;
      if (queued) want(queued.id, queued.file);
    });
  };

  const want = (id: string, file: Blob) => {
    const at = held.findIndex((entry) => entry.id === id);
    if (at >= 0) { held.push(...held.splice(at, 1)); return; } // most recently wanted: kept longest
    if (without.has(id) || making === id) return;
    if (making !== null) { next = { id, file }; return; }
    start(id, file);
  };

  const clear = () => {
    generation += 1;
    for (const entry of held.splice(0)) deps.revoke(entry.url);
    without.clear();
    making = null;
    next = null;
  };

  return { want, clear };
}

/** One preview job in a measure worker of its own, stopped afterwards (or when it runs out of time). */
export function previewInWorker(file: Blob): Promise<Blob | null> {
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./measureWorker.ts', import.meta.url), { type: 'module' });
    let timer: ReturnType<typeof setTimeout> | null = null;
    const end = (blob: Blob | null) => { if (timer) clearTimeout(timer); timer = null; worker.terminate(); resolve(blob); };
    timer = setTimeout(() => end(null), PREVIEW_TIMEOUT_MS);
    worker.onmessage = (event: MessageEvent<PreviewReply>) => end(event.data?.type === 'preview' ? event.data.preview : null);
    worker.onerror = (event) => { event.preventDefault(); end(null); };
    const job: PreviewJob = { type: 'preview', job: 1, file, edge: LARGE_PREVIEW_EDGE };
    worker.postMessage(job);
  });
}
