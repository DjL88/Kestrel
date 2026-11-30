/**
 * The screen-size previews (the camera's mid JPEG, or the picture at 2,048 px) the engine keeps as object URLs for
 * Choose's large view, the side panel and Edit before the analyse. A small LRU: at most `SCREEN_PREVIEW_LIMIT` at a
 * time (the photo on screen and its neighbours, with room to step back), and every URL let go is handed to `onEvict`
 * so the engine revokes it. Pure: no DOM, no workers.
 */

export const SCREEN_PREVIEW_LIMIT = 8;

export class ScreenPreviewCache {
  /** Least recently used first (a Map keeps insertion order; a touch re-inserts). */
  private readonly held = new Map<string, string>();
  private readonly limit: number;

  constructor(private readonly onEvict: (id: string, url: string) => void, limit = SCREEN_PREVIEW_LIMIT) {
    this.limit = Math.max(1, Math.floor(limit));
  }

  get size(): number {
    return this.held.size;
  }

  /** The photo's preview URL (now the most recently used), or null. */
  get(id: string): string | null {
    const url = this.held.get(id);
    if (url === undefined) return null;
    this.held.delete(id);
    this.held.set(id, url);
    return url;
  }

  /** Keep a preview; an older one for the same photo, and the least recently used beyond the limit, are let go. */
  put(id: string, url: string): void {
    const old = this.held.get(id);
    this.held.delete(id);
    if (old !== undefined && old !== url) this.onEvict(id, old);
    this.held.set(id, url);
    while (this.held.size > this.limit) {
      const [oldestId, oldestUrl] = this.held.entries().next().value as [string, string];
      this.held.delete(oldestId);
      this.onEvict(oldestId, oldestUrl);
    }
  }

  delete(id: string): void {
    const url = this.held.get(id);
    if (url === undefined) return;
    this.held.delete(id);
    this.onEvict(id, url);
  }

  clear(): void {
    const all = [...this.held];
    this.held.clear();
    for (const [id, url] of all) this.onEvict(id, url);
  }

  /** The photos held, least recently used first (for tests and the debug readout). */
  ids(): string[] {
    return [...this.held.keys()];
  }
}
