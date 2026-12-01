/**
 * What the V3 photo sources share (cloudPhotoSources.ts for Dropbox, OneDrive and Google Drive; nasSource.ts for a NAS):
 * the error the UI turns into words, and one change signal so Settings › Drives and Add always agree.
 */

/** What went wrong, in words the UI turns into a message. */
export class SourceError extends Error {
  constructor(readonly reason: 'signIn' | 'offline' | 'notFound' | 'changed' | 'busy' | 'failed', message: string = reason) { super(message); }
}

const listeners = new Set<() => void>();
let version = 0;
/** Told whenever a source is connected or disconnected here. */
export function subscribePhotoSources(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** Changes whenever a source is connected or disconnected (for useSyncExternalStore). */
export const photoSourcesVersion = () => version;
export function photoSourcesChanged(): void { version += 1; for (const listener of [...listeners]) listener(); }
