/**
 * Combining photos (a panorama or a focus stack) off the interface thread. A thin adapter: every request is handled by
 * `runCombine` (combineOffThread.ts), which the unit tests run directly. Started by `combineOffThread.ts`.
 */
import { runCombine, type CombineMessage, type CombineRequest } from './combineOffThread';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<CombineRequest>) => void) | null;
  postMessage(message: CombineMessage, transfer?: Transferable[]): void;
};

scope.onmessage = (event) => {
  void runCombine(event.data, (share, stage) => scope.postMessage({ type: 'progress', share, stage }))
    .then((outcome) => scope.postMessage({ type: 'result', outcome }))
    .catch((error: unknown) => scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) }));
};
