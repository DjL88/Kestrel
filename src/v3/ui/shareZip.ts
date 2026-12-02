/**
 * Share › "Save as: Files | ZIP" (V2's Save as ZIP, simpler): every file of one save goes into one ZIP, written where
 * the files would have gone (a download in a browser; the chosen folder in the desktop app). A ZIP is held in memory
 * until it is written, so a large save is split into parts of at most ZIP_PART_BYTES ("…-2.zip", "…-3.zip"), each
 * written as soon as it is full: nothing is ever dropped to make it fit, and memory stays bounded.
 *
 * Honest counts: `close()` says how many files are really in written ZIPs; a part that could not be written is named,
 * and its files are not counted as saved. Pure apart from the archive and the save it is handed (tests pass fakes).
 */
import { archiveExports } from '../../providers/zipArchive';
import type { SavingFiles } from '../../providers/v3Save';

export const ZIP_PART_BYTES = 500_000_000;

export interface ZipSaving extends SavingFiles {
  /** Write what is left and distinguish unwritten ZIP parts from a declined Save dialog. */
  close(): Promise<{ written: number; writtenKeys: string[]; failedParts: string[]; cancelledParts: string[] }>;
}

/** "inflight-share-2026-12-01.zip", in the person's own time zone. */
export function zipName(kind: 'share' | 'carousel', when: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `inflight-${kind}-${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}.zip`;
}

export function zipSaving(
  inner: SavingFiles, name: string,
  options: { partBytes?: number; archive?: (files: File[]) => Promise<Blob> } = {},
): ZipSaving {
  const partBytes = options.partBytes ?? ZIP_PART_BYTES;
  const archive = options.archive ?? archiveExports;
  let files: { file: File; key?: string }[] = [];
  let bytes = 0;
  let part = 1;
  let written = 0;
  const writtenKeys: string[] = [];
  const failedParts: string[] = [];
  const cancelledParts: string[] = [];
  let pending: Promise<void> = Promise.resolve();
  const requireDestination = () => {
    if (inner.declined?.()) throw new Error('msgExportCancelled');
  };
  const partName = (n: number) => (n === 1 ? name : name.replace(/\.zip$/i, `-${n}.zip`));
  /** Write the files gathered so far as one ZIP (a failure is recorded, not thrown: the save goes on). */
  const flush = async () => {
    if (!files.length) return;
    const batch = files;
    const label = partName(part);
    files = []; bytes = 0; part += 1;
    try {
      await inner.save(await archive(batch.map((entry) => entry.file)), label);
      written += batch.length;
      for (const entry of batch) if (entry.key !== undefined) writtenKeys.push(entry.key);
    } catch {
      if (inner.declined?.()) cancelledParts.push(label);
      else failedParts.push(label);
    }
  };
  return {
    where: inner.where,
    declined: inner.declined,
    save(blob, fileName, entryKey) {
      // Cloud and device exports can finish together. Finish any in-flight part before another entry can be added.
      const saved = pending.then(async () => {
        requireDestination();
        // A part that would pass the limit is written first; a single file larger than the limit gets a part of its own.
        if (files.length && bytes + blob.size > partBytes) await flush();
        requireDestination();
        files.push({ file: new File([blob], fileName, { type: blob.type, lastModified: Date.now() }), key: entryKey });
        bytes += blob.size;
      });
      pending = saved.catch(() => undefined);
      return saved;
    },
    async close() {
      await pending;
      if (!inner.declined?.()) await flush();
      return { written, writtenKeys: [...writtenKeys], failedParts: [...failedParts], cancelledParts: [...cancelledParts] };
    },
  };
}
