/**
 * Export helpers. Where the files go (a download in the browser, the chosen place in the desktop app) is decided by the
 * save adapter, src/providers/v3Save.ts. Originals are never written.
 */
import type { V3ExportRequest, V3FormatId } from '../contract';
import { cleanFormats } from './formats';

/** A short pause between downloads, so the browser does not merge or block a run of them. */
export const DOWNLOAD_GAP_MS = 350;

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The formats an export request asks for. With `formats` given, the known ones in the screen's order (at least one,
 * else full size); without, the one whole-picture file the request has always meant: full size, or 2048 px.
 */
export function exportFormatsOf(request: Pick<V3ExportRequest, 'formats' | 'longEdge'>): V3FormatId[] {
  if (request.formats) {
    const chosen = cleanFormats(request.formats);
    return chosen.length > 0 ? chosen : ['full'];
  }
  return request.longEdge && request.longEdge > 0 ? ['long2048'] : ['full'];
}
