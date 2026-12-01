/**
 * Culling speed as the person sees it: from the key that moves to the next photo in Choose to that photo's picture
 * painted in "This photo" (the Loupe) or the large view. Not the selection changing (that is instant), the picture on
 * screen: loaded, decoded and through one frame. Marked as `v3:cull-next` with `{ id, ms, key, view, source }` for the
 * benchmark (scripts/bench-v3-e2e.mjs) to read. Nothing else reads it and it changes nothing on screen.
 *
 * Only the first picture painted after the key counts (the grid thumbnail, or the camera's mid preview if that is
 * already there); a better picture arriving later is a different number. A newer key press replaces an older one
 * that never got its picture.
 */

export interface CullStart { id: string; key: string; at: number }
export interface CullNextDetail { id: string; ms: number; key: string; view: string; source: string }

/** The mark's detail when `shownId` is the photo the pending key moved to, else null (a different photo's picture). */
export function cullNextDetail(pending: CullStart | null, shownId: string, view: string, source: string, paintedAt: number): CullNextDetail | null {
  if (!pending || pending.id !== shownId) return null;
  return { id: shownId, ms: Math.max(0, Math.round(paintedAt - pending.at)), key: pending.key, view, source };
}

/**
 * When the key happened: its event time stamp (which includes any wait before the handler ran) when that is on the
 * page clock and not in the future or over a second old, else now. Synthetic key events (automation) can carry a
 * time stamp from another clock.
 */
export function keyTime(stamp: number | undefined, nowMs: number): number {
  return stamp !== undefined && Number.isFinite(stamp) && stamp <= nowMs && nowMs - stamp < 1000 ? stamp : nowMs;
}

let pending: CullStart | null = null;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** A key moved the selection to `id`: start the clock from the key event's time stamp (see keyTime). */
export function cullStarted(id: string, key: string, stamp?: number): void {
  pending = { id, key, at: keyTime(stamp, now()) };
}

/** Runs `then` after the next frame is painted (a frame callback runs before paint; the task after it runs after). */
function afterPaint(then: () => void) {
  if (typeof requestAnimationFrame !== 'function') { then(); return; }
  requestAnimationFrame(() => setTimeout(then, 0));
}

/** A picture finished loading in `view` for photo `id`: when a culling key is waiting for it, mark once it is painted. */
export function cullPictureLoaded(id: string, view: string, source: string, image?: HTMLImageElement | null): void {
  const waiting = pending;
  if (!waiting || waiting.id !== id) return;
  const decoded = image && typeof image.decode === 'function' ? image.decode().catch(() => undefined) : Promise.resolve();
  void decoded.then(() => afterPaint(() => {
    // Another key may have moved on while this one decoded: its picture is the one to time then.
    if (pending !== waiting) return;
    const detail = cullNextDetail(waiting, id, view, source, now());
    pending = null;
    if (!detail) return;
    try { performance.mark('v3:cull-next', { detail }); } catch { /* marks are optional */ }
  }));
}
