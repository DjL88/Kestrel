/**
 * Whether an Instagram-ready run is working, for its button (read with useSyncExternalStore). It lives outside the
 * workspace's actions, which are only rebuilt when their own inputs change, so the button always shows the true state.
 */
let busy = false;
const listeners = new Set<() => void>();

export function setInstagramReadyBusy(next: boolean): void {
  if (busy === next) return;
  busy = next;
  for (const listener of [...listeners]) listener();
}

export const instagramReadyBusy = {
  subscribe: (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  getSnapshot: (): boolean => busy,
};
