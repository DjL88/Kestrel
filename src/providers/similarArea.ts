import { prepareSimilarImage, selectSimilar, type GrownArea, type SimilarImage, type SimilarSelection, type SimilarTap } from '../core/similarArea';
import type { SimilarReply, SimilarRequest } from './similarAreaWorker';

/** How the worker is started; replaced in tests. Null where workers are not available (the work then runs here). */
export type StartSimilarWorker = () => Worker | null;
const startWorker: StartSimilarWorker = () =>
  typeof Worker === 'undefined' ? null : new Worker(new URL('./similarAreaWorker.ts', import.meta.url), { type: 'module' });

/**
 * Select similar area for the page: the photo is handed to a worker once, and each tap is answered there, so the
 * interface never waits on it. Without workers (or if the worker fails to start) the same functions run here, after a
 * yield so the tap is drawn first. No model, no download, nothing leaves this device.
 */
export function createSimilarArea(start: StartSimilarWorker = startWorker) {
  let worker: Worker | null | undefined;
  let nextId = 1;
  const pending = new Map<number, { resolve: (reply: SimilarReply) => void; reject: (error: Error) => void }>();
  // Kept here as well, so the work can carry on here if the worker stops.
  let photo: { key: string; width: number; height: number; data: Uint8ClampedArray } | null = null;
  let local: { key: string; image: SimilarImage; cache: Map<string, GrownArea> } | null = null;

  const failAll = (error: Error) => { for (const { reject } of pending.values()) reject(error); pending.clear(); };
  const getWorker = (): Worker | null => {
    if (worker !== undefined) return worker;
    try { worker = start(); } catch { worker = null; }
    if (worker) {
      worker.onmessage = (event: MessageEvent<SimilarReply>) => {
        const waiting = pending.get(event.data.id);
        if (!waiting) return;
        pending.delete(event.data.id);
        waiting.resolve(event.data);
      };
      worker.onerror = (event) => {
        event.preventDefault?.();
        worker?.terminate();
        worker = null; // carry on here from now on
        failAll(new Error('Select similar area stopped. Nothing was changed.'));
      };
    }
    return worker;
  };
  const ask = (request: SimilarRequest, transfer: Transferable[] = []) => new Promise<SimilarReply>((resolve, reject) => {
    const running = getWorker();
    if (!running) { reject(new Error('no worker')); return; }
    pending.set(request.id, { resolve, reject });
    running.postMessage(request, transfer);
  });
  const here = async (taps: readonly SimilarTap[]): Promise<SimilarSelection> => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (!photo) throw new Error('The photo is not ready for Select similar area.');
    if (!local || local.key !== photo.key) local = { key: photo.key, image: prepareSimilarImage(photo.width, photo.height, photo.data), cache: new Map() };
    if (local.cache.size > 48) local.cache.clear();
    return selectSimilar(local.image, taps, local.cache);
  };

  return {
    /** Hand over the framed photo (RGBA, at most SIMILAR_EDGE on the long edge). Replaces any photo before it. */
    async prepare(key: string, width: number, height: number, rgba: Uint8ClampedArray): Promise<void> {
      photo = { key, width, height, data: rgba };
      local = null;
      if (!getWorker()) return;
      const copy = rgba.slice().buffer as ArrayBuffer;
      const reply = await ask({ id: nextId++, type: 'prepare', key, width, height, data: copy }, [copy]).catch(() => null);
      if (reply && !reply.ok) throw new Error(reply.error);
    },
    /** The area from all of its taps (see selectSimilar). */
    async select(key: string, taps: readonly SimilarTap[]): Promise<SimilarSelection> {
      if (!photo || photo.key !== key) throw new Error('The photo is not ready for Select similar area.');
      if (!getWorker()) return here(taps);
      const reply = await ask({ id: nextId++, type: 'select', key, taps: taps.map((tap) => ({ ...tap })) }).catch(() => null);
      if (!reply) return here(taps);
      if (!reply.ok) throw new Error(reply.error);
      if (!('data' in reply)) throw new Error('Select similar area stopped. Nothing was changed.');
      return {
        mask: { w: reply.w, h: reply.h, data: new Uint8Array(reply.data), soft: new Uint8Array(reply.soft), score: 0, coverage: reply.coverage },
        share: reply.share, refused: reply.refused,
      };
    },
    /** Let the photo go (the session finished). */
    forget() { photo = null; local = null; },
  };
}

/** The app's one instance. */
export const similarArea = createSimilarArea();
