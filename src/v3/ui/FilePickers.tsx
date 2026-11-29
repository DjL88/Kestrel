/**
 * The two hidden file inputs (photos, and a whole folder). Buttons anywhere open them through the handle. Files are
 * only read; nothing is written back.
 */
import { useImperativeHandle, useRef, type Ref } from 'react';
import { PHOTO_ACCEPT } from '../../core/rawFormats';

/** Everything the picker offers: RAW (every listed camera, Nikon HE/HE* included), JPEG, HEIC/HEIF, PNG, WebP, AVIF. */
export const V3_ACCEPT = `${PHOTO_ACCEPT},.avif,image/avif`;

export interface FilePickersHandle {
  openFiles(): void;
  openFolder(): void;
}

export function FilePickers({ ref, onFiles }: { ref: Ref<FilePickersHandle>; onFiles: (files: File[]) => void }) {
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => ({
    openFiles: () => files.current?.click(),
    openFolder: () => folder.current?.click(),
  }), []);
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
