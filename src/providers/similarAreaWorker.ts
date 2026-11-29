/// <reference lib="webworker" />
import { prepareSimilarImage, selectSimilar, type GrownArea, type SimilarImage, type SimilarTap } from '../core/similarArea';

export type SimilarRequest =
  | { id: number; type: 'prepare'; key: string; width: number; height: number; data: ArrayBuffer }
  | { id: number; type: 'select'; key: string; taps: SimilarTap[] };
export type SimilarReply =
  | { id: number; ok: true; prepared: true }
  | { id: number; ok: true; w: number; h: number; data: ArrayBuffer; soft: ArrayBuffer; coverage: number; share: number; refused: null | 'spreads' }
  | { id: number; ok: false; error: string };

/**
 * Select similar area off the page thread: the photo (at most 768 px on the long edge) is prepared once, and each tap
 * rebuilds the area from all of its taps here, keeping each tap's grow for the next one. One photo at a time.
 */
let current: { key: string; image: SimilarImage; cache: Map<string, GrownArea> } | null = null;

self.onmessage = (event: MessageEvent<SimilarRequest>) => {
  const request = event.data;
  try {
    if (request.type === 'prepare') {
      current = { key: request.key, image: prepareSimilarImage(request.width, request.height, new Uint8ClampedArray(request.data)), cache: new Map() };
      self.postMessage({ id: request.id, ok: true, prepared: true } satisfies SimilarReply);
      return;
    }
    if (!current || current.key !== request.key) throw new Error('The photo is not ready for Select similar area.');
    if (current.cache.size > 48) current.cache.clear();
    const { mask, share, refused } = selectSimilar(current.image, request.taps, current.cache);
    const data = mask.data.buffer as ArrayBuffer, soft = (mask.soft ?? new Uint8Array(mask.w * mask.h)).buffer as ArrayBuffer;
    self.postMessage({ id: request.id, ok: true, w: mask.w, h: mask.h, data, soft, coverage: mask.coverage, share, refused } satisfies SimilarReply, [data, soft]);
  } catch (error) {
    self.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.message : 'Select similar area stopped.' } satisfies SimilarReply);
  }
};
