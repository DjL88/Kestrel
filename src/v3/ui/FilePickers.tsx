/**
 * The two hidden file inputs (photos, and a whole folder). Buttons anywhere open them through the handle. Files are
 * only read; nothing is written back. In the desktop app, with the preview switched on, the system's own dialogs open
 * instead, so each photo is linked by its path (`providers/v3LinkedFiles.ts`) and its project can reopen it later. In a
 * browser that keeps file handles (Chrome, Edge on a computer) the browser's own pickers open, so the project reopens
 * its photos without asking for the folder again (`providers/v3WebFiles.ts`); elsewhere the inputs are used.
 */
import { useImperativeHandle, useRef, type Ref } from 'react';
import { PHOTO_ACCEPT } from '../../core/rawFormats';
import { canLinkFiles, pickLinkedFiles } from '../../providers/v3LinkedFiles';
import { canRememberWebFiles, pickWebFiles } from '../../providers/v3WebFiles';
import type { V3LinkedFile } from '../contract';

/**
 * Everything the picker offers: RAW (every listed camera, Nikon HE/HE* included), JPEG, HEIC/HEIF, PNG, WebP, AVIF, and
 * XMP sidecars chosen with their photos (their stars and picks are read, `useSidecars.ts`).
 */
export const V3_ACCEPT = `${PHOTO_ACCEPT},.avif,image/avif,.xmp`;

export interface FilePickersHandle {
  openFiles(): void;
  openFolder(): void;
}

export function FilePickers({ ref, onFiles, onFailed, onUnreadable, onListing }: {
  ref: Ref<FilePickersHandle>;
  onFiles: (files: (File | V3LinkedFile)[]) => void;
  /** The desktop dialog's photos could not be listed (an unreadable or very large folder). */
  onFailed: () => void;
  onUnreadable: (names: readonly string[]) => void;
  /**
   * The desktop dialog closed with a choice and its photos are being listed (a folder of thousands takes a while): the
   * count so far, then null once the list is handed on (or failed). Shown as a job, so the wait is never silent.
   */
  onListing?: (listing: { done: number; total: number } | null) => void;
}) {
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const nativePicking = useRef(false);
  useImperativeHandle(ref, () => {
    const input = (kind: 'files' | 'folder') => (kind === 'files' ? files : folder).current?.click();
    const native = (kind: 'files' | 'folder') => {
      // A second Add action during discovery must not open another dialog or clear the running listing job.
      if (nativePicking.current) return;
      nativePicking.current = true;
      const done = () => { nativePicking.current = false; onListing?.(null); };
      void pickLinkedFiles(kind, {
        onChosen: () => onListing?.({ done: 0, total: 0 }),
        onProgress: (count, total) => onListing?.({ done: count, total }),
      }).then((chosen) => {
        done();
        if (chosen === 'cancelled') return;
        if (chosen.files.length || !chosen.unreadable.length) onFiles(chosen.files);
        if (chosen.unreadable.length) onUnreadable(chosen.unreadable);
      }, () => { done(); onFailed(); });
    };
    // The browser's picker; where it will not open (no recent press, or blocked), the plain input instead, as before.
    const web = (kind: 'files' | 'folder') => {
      void pickWebFiles(kind).then((chosen) => {
        if (chosen === 'unavailable') input(kind);
        else if (chosen !== 'cancelled') onFiles(chosen);
      }, onFailed);
    };
    const via = canLinkFiles() ? native : canRememberWebFiles() ? web : input;
    return { openFiles: () => via('files'), openFolder: () => via('folder') };
  }, [onFiles, onFailed, onUnreadable, onListing]);
  const take = (input: HTMLInputElement) => {
    const chosen = Array.from(input.files ?? []);
    input.value = ''; // the same files can be added again later
    onFiles(chosen);
  };
  // `webkitdirectory` is not in React's types; every current browser supports it.
  const folderProps = { webkitdirectory: '', directory: '' } as Record<string, string>;
  return (
    <div hidden>
      <input ref={files} type="file" multiple accept={V3_ACCEPT} data-testid="v3-add-input" tabIndex={-1} aria-hidden="true"
        onChange={(event) => take(event.currentTarget)} />
      <input ref={folder} type="file" multiple {...folderProps} data-testid="v3-add-folder-input" tabIndex={-1} aria-hidden="true"
        onChange={(event) => take(event.currentTarget)} />
    </div>
  );
}
