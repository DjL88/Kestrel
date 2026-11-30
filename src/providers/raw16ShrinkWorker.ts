/// <reference lib="webworker" />
import { shrinkRgb16 } from '../core/master16';

/**
 * Shrinks a full-size 16-bit RAW picture to the editor's kept copy off the main thread (6,048 to 2,560 px is a few hundred
 * milliseconds, 8,256 px longer), so opening a RAW never stalls panning, zooming or a slider. The full picture's buffer
 * is handed over and dropped here; only the small copy is handed back. One job per worker.
 */
self.onmessage = (event: MessageEvent<{ width: number; height: number; data: ArrayBuffer; offset: number; length: number; maxEdge: number }>) => {
  const { width, height, data, offset, length, maxEdge } = event.data;
  try {
    const small = shrinkRgb16({ width, height, data: new Uint16Array(data, offset, length) }, maxEdge);
    const buffer = small.data.buffer as ArrayBuffer;
    self.postMessage({ width: small.width, height: small.height, data: buffer, offset: small.data.byteOffset, length: small.data.length }, [buffer]);
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'The 16-bit copy could not be made.' });
  }
};
