import type { DragEvent as ReactDragEvent } from 'react';

/**
 * Files from a drop, folders included (read through the browser's entry API, every level). Only reads; nothing is
 * copied or written. Falls back to the plain file list where the entry API is missing.
 */

interface EntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (ok: (file: File) => void, fail: (error: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (entries: EntryLike[]) => void, fail: (error: unknown) => void) => void };
}

/** Folders with more than this many files are still read; this only stops a runaway walk (links that loop). */
const MAX_FILES = 50_000;

export async function filesFromDrop(data: DataTransfer): Promise<File[]> {
  return dropReader(data)();
}

/**
 * What a drop holds, taken now (the browser empties a drop once its event is over), read later only if asked: the
 * caller may use the drop's file handles instead (`providers/v3WebFiles.ts`), and then nothing is walked twice.
 */
export function dropReader(data: DataTransfer): () => Promise<File[]> {
  const items = Array.from(data.items ?? []);
  const entries = items
    .map((item) => (item.kind === 'file' && typeof (item as unknown as { webkitGetAsEntry?: () => EntryLike | null }).webkitGetAsEntry === 'function'
      ? (item as unknown as { webkitGetAsEntry: () => EntryLike | null }).webkitGetAsEntry()
      : null))
    .filter((entry): entry is EntryLike => Boolean(entry));
  const files = entries.length === 0 ? Array.from(data.files ?? []) : [];
  return async () => {
    if (entries.length === 0) return files;
    const out: File[] = [];
    for (const entry of entries) await walk(entry, out);
    return out;
  };
}

async function walk(entry: EntryLike, out: File[]): Promise<void> {
  if (out.length >= MAX_FILES) return;
  if (entry.isFile && entry.file) {
    const file = await new Promise<File | null>((resolve) => entry.file!(resolve, () => resolve(null)));
    if (file && !file.name.startsWith('.')) out.push(file);
    return;
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // readEntries returns a batch at a time (100 in Chrome) until it returns none.
    for (;;) {
      const batch = await new Promise<EntryLike[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
      if (batch.length === 0) break;
      for (const child of batch) await walk(child, out);
    }
  }
}

/** Whether a drag carries files (not text or a link), so the page only offers a drop for photos. */
export const dragHasFiles = (event: DragEvent | ReactDragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
