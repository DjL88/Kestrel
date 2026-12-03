/** Keep the current high-resolution preview without retaining a second one beyond the working-copy byte budget. */
export const WORKING_COPY_LIMIT = 6;
export const WORKING_COPY_BYTES = 6 * 2560 * 1707 * 6;

export function keepWorkingCopy<P extends { data: { byteLength: number } }>(cache: Map<string, P>, id: string, picture: P): void {
  cache.delete(id);
  cache.set(id, picture);
  let bytes = 0;
  for (const kept of cache.values()) bytes += kept.data.byteLength;
  // The current photo alone may exceed the budget (a large square preview). Never evict the photo being edited.
  while (cache.size > 1 && (cache.size > WORKING_COPY_LIMIT || bytes > WORKING_COPY_BYTES)) {
    const oldest = cache.keys().next().value!;
    bytes -= cache.get(oldest)!.data.byteLength;
    cache.delete(oldest);
  }
}
