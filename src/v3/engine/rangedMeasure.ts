/**
 * What measuring a linked RAW needs, read by byte ranges instead of reading the whole original (desktop app).
 *
 * The measure worker reads a RAW's EXIF and the camera's own embedded previews (the mid copy, else the thumbnail chain);
 * it never needs the sensor data. Reading the whole linked original across the desktop bridge took about 860 ms for a
 * 61 MB Z 8 NEF and held the page for about 330 ms while the bytes were copied, one file at a time (measured 1 Dec
 * 2026 in the Linux desktop app): a 40-photo import took 35 s against 2.6 s in a browser, with clicks waiting 0.5 s.
 * Here the same extractors run on a ranged view of the file (rangeBlob.ts, as V2's import does), and the worker gets
 * the EXIF head and the two previews ready-made (`MeasureJob.prefetched`). Same extractors, same bytes: the same
 * previews and the same measures. EXIF from the first 1 MiB was identical to the whole file on 120 of 120 real photos
 * (rangeBlob.ts EXIF_HEAD_BYTES).
 *
 * Pure apart from what is passed in, so it is unit-tested under Node (rangedMeasure.test.ts).
 */

/** Enough of a Blob for the preview extractors (size, slice, arrayBuffer): a real Blob or a RangeBlob. */
export interface BlobLike {
  readonly size: number;
  slice(start?: number, end?: number, type?: string): BlobLike;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface RangedOriginal {
  blob: BlobLike;
  /** Release the file and confirm it is still the photo that was added (throws if it changed meanwhile). */
  done(): Promise<void>;
}

export type Extract = (file: Blob) => Promise<Blob | null>;

export interface RawExtractors {
  /** The camera's mid-size copy (about 1,620 px). */
  mid: Extract;
  /** The measuring preview, tried in this order (as the worker does). */
  chain: readonly Extract[];
}

export interface RangedMeasureInputs {
  /** The first `headBytes` of the original, as a File for the EXIF reader. */
  head: File;
  prefetched: { mid: Blob | null; preview: Blob | null };
}

export async function rangedMeasureInputs(open: () => Promise<RangedOriginal>, name: string, lastModified: number, extract: RawExtractors, headBytes: number): Promise<RangedMeasureInputs> {
  const range = await open();
  let failed: unknown = null;
  let result: RangedMeasureInputs | null = null;
  try {
    const blob = range.blob as unknown as Blob;
    const headBuffer = await blob.slice(0, Math.min(blob.size, headBytes)).arrayBuffer();
    const head = new File([headBuffer], name, { lastModified });
    const mid = await extract.mid(blob).catch(() => null);
    let preview: Blob | null = null;
    for (const step of extract.chain) {
      preview = await step(blob).catch(() => null);
      if (preview) break;
    }
    result = { head, prefetched: { mid, preview } };
  } catch (error) {
    failed = error;
  }
  // Always released; and a file that changed while it was read is never measured.
  await range.done();
  if (failed || !result) throw failed ?? new Error('The original could not be read.');
  return result;
}
