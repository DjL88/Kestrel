/**
 * Whether this web engine can run InFlight V3 at all. V3 reads every photo in module workers with `OffscreenCanvas` and
 * `createImageBitmap` (src/v3/engine/decode.ts, measureWorker.ts), which Safari's engine has only from 16.4. The Mac app
 * starts from macOS 11, where Safari can be updated to 16.4 or later; a Mac (or a browser) that has not been is told so
 * in plain words before anything starts (src/v3/main.tsx), instead of opening and then failing to read every photo.
 */
export interface WebEngineScope {
  OffscreenCanvas?: unknown;
  createImageBitmap?: unknown;
  Worker?: unknown;
}

export function webEngineTooOld(scope: WebEngineScope): boolean {
  const canvas = scope.OffscreenCanvas;
  return typeof canvas !== 'function'
    || typeof (canvas as { prototype?: { convertToBlob?: unknown } }).prototype?.convertToBlob !== 'function'
    || typeof scope.createImageBitmap !== 'function'
    || typeof scope.Worker !== 'function';
}
