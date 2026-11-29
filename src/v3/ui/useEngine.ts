import { useCallback, useSyncExternalStore } from 'react';
import type { V3Engine, V3Snapshot } from '../contract';

/** The engine's current snapshot; re-renders when the engine says something changed. */
export function useSnapshot(engine: V3Engine): V3Snapshot {
  // Wrapped so an engine written as a class (methods that need `this`) works too.
  const subscribe = useCallback((listener: () => void) => engine.subscribe(listener), [engine]);
  const read = useCallback(() => engine.snapshot(), [engine]);
  return useSyncExternalStore(subscribe, read, read);
}
