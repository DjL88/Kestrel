/**
 * Saving an exported picture in the browser: an ordinary download through an `<a download>` link. Originals are never
 * written; no file-system write API is used.
 */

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
