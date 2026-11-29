/**
 * Saving an exported picture in the browser: an ordinary download through an `<a download>` link. Originals are never
 * written; no file-system write API is used.
 */
import type { V3ExportRequest, V3FormatId } from '../contract';
import { cleanFormats } from './formats';

/** How long a download's object URL is kept before it is let go (the browser has copied it by then). */
const REVOKE_AFTER_MS = 60_000;
/** A short pause between downloads, so the browser does not merge or block a run of them. */
export const DOWNLOAD_GAP_MS = 350;

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
  }
}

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
