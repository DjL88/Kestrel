/**
 * One ZIP of finished files (V2's "Save as ZIP", moved here from `browserExport.ts` so V3 can use it without V2's
 * export renderer). Stored, not compressed: JPEG and TIFF files gain nothing from it and it keeps the job fast. Names
 * that meet are numbered ("a.jpg", "a-2.jpg"). The files are only read.
 */
export async function archiveExports(files: File[]): Promise<Blob> {
  const { Zip, ZipPassThrough } = await import('fflate');
  const chunks: BlobPart[] = [];
  let result: Blob | undefined;
  let failure: Error | undefined;
  const zip = new Zip((error, chunk, done) => {
    if (error) { failure = error; return; }
    chunks.push(new Uint8Array(chunk));
    if (done) result = new Blob(chunks, { type: 'application/zip' });
  });
  const names = new Set<string>();
  for (const file of files) {
    let name = file.name;
    let number = 2;
    const dot = name.lastIndexOf('.');
    while (names.has(name)) name = dot > 0 ? `${file.name.slice(0, dot)}-${number++}${file.name.slice(dot)}` : `${file.name}-${number++}`;
    names.add(name);
    const entry = new ZipPassThrough(name);
    const date = new Date(file.lastModified);
    entry.mtime = date.getFullYear() >= 1980 && date.getFullYear() <= 2099 ? date : undefined;
    zip.add(entry);
    const reader = file.stream().getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        entry.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    entry.push(new Uint8Array(), true);
  }
  zip.end();
  if (failure || !result) throw failure ?? new Error('Could not create the export archive.');
  return result;
}
