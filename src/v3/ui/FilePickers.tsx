/**
 * The two hidden file inputs (photos, and a whole folder). Buttons anywhere open them through the handle. Files are
 * only read; nothing is written back. In the desktop app, with the preview switched on, the system's own dialogs open instead, so each photo is linked
 * by its path (`providers/v3LinkedFiles.ts`) and its project can reopen it later; a browser keeps the inputs.
 */
import { useImperativeHandle, useRef, type Ref } from 'react';
import { PHOTO_ACCEPT } from '../../core/rawFormats';
import { canLinkFiles, pickLinkedFiles } from '../../providers/v3LinkedFiles';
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

export function FilePickers({ ref, onFiles, onFailed }: {
  ref: Ref<FilePickersHandle>;
  onFiles: (files: (File | V3LinkedFile)[]) => void;
  /** The desktop dialog's photos could not be listed (an unreadable or very large folder). */
  onFailed: () => void;
}) {
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => {
    const native = (kind: 'files' | 'folder') => {
      void pickLinkedFiles(kind).then((chosen) => { if (chosen !== 'cancelled') onFiles(chosen); }, onFailed);
    };
    return canLinkFiles()
      ? { openFiles: () => native('files'), openFolder: () => native('folder') }
      : { openFiles: () => files.current?.click(), openFolder: () => folder.current?.click() };
  }, [onFiles, onFailed]);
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
