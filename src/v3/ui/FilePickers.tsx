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

export function FilePickers({ ref, onFiles, onFailed, onUnreadable }: {
  ref: Ref<FilePickersHandle>;
  onFiles: (files: (File | V3LinkedFile)[]) => void;
  /** The desktop dialog's photos could not be listed (an unreadable or very large folder). */
  onFailed: () => void;
  onUnreadable: (names: readonly string[]) => void;
}) {
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => {
    const input = (kind: 'files' | 'folder') => (kind === 'files' ? files : folder).current?.click();
    const native = (kind: 'files' | 'folder') => {
      void pickLinkedFiles(kind).then((chosen) => {
        if (chosen === 'cancelled') return;
        if (chosen.files.length || !chosen.unreadable.length) onFiles(chosen.files);
        if (chosen.unreadable.length) onUnreadable(chosen.unreadable);
      }, onFailed);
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
  }, [onFiles, onFailed, onUnreadable]);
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
