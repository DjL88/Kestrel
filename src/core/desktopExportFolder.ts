import { exportFolderName } from './exportBatchQueue';
import { safeExportName } from './exportPlace';
import { writeExclusiveBlob, type ExclusiveWriteHandle } from './exclusiveExportWrite';

/**
 * The native shell supplies path joining and exclusive filesystem access.
 * Nothing is uploaded; export files go only beneath the folder picked by the photographer.
 */
export interface DesktopExportIO {
  join(...segments: string[]): Promise<string>;
  mkdir(path: string): Promise<void>;
  openExclusive(path: string): Promise<ExclusiveWriteHandle>;
  removeIncomplete(path: string): Promise<void>;
  /**
   * Create a new file holding exactly these bytes in one call, refusing if the path exists (createNew), when the shell
   * offers it. The desktop app's file handle sent each write as JSON (a 15 MB JPEG became about 50 MB of text, 4.6 s,
   * measured 1 Dec 2026); this sends the bytes as they are. Same bytes on disk either way.
   */
  writeNew?(path: string, bytes: Uint8Array): Promise<void>;
  /** Is something at this path already? Only asked before `writeNew`. */
  exists?(path: string): Promise<boolean>;
}

/** The operating system's "already exists" (POSIX EEXIST 17; Windows ERROR_FILE_EXISTS 80, ERROR_ALREADY_EXISTS 183). */
export function isAlreadyExists(error: unknown): boolean {
  const text = String((error as { message?: unknown })?.message ?? error);
  return /already exists|file exists|\(os error (17|80|183)\)/i.test(text);
}

function safePart(value: string): boolean {
  if (!value || value !== value.trim() || /[. ]$/.test(value) ||
      /[\u0000-\u001f<>:"\/\\|?*]/.test(value) || value === '.' || value === '..') return false;
  // Windows treats these device names as reserved even when followed by an extension.
  return !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(value);
}

/** A user-selected destination for an app-lifetime serial export job. */
export function createDesktopFolderDestination(root: string, io: DesktopExportIO) {
  return {
    folder: root,
    async save(file: File, subfolder: string, signal: AbortSignal): Promise<void> {
      signal.throwIfAborted();
      if (!safePart(file.name) || safeExportName(file.name) !== file.name) {
        throw new Error('This export has an unsafe filename. No file was written.');
      }
      if (subfolder && (!safePart(subfolder) || exportFolderName(subfolder) !== subfolder)) {
        throw new Error('This export has an unsafe destination folder. No file was written.');
      }
      const destination = subfolder ? await io.join(root, subfolder) : root;
      if (subfolder) await io.mkdir(destination);
      signal.throwIfAborted();
      const path = await io.join(destination, file.name);
      signal.throwIfAborted();
      if (io.writeNew && io.exists) {
        // One call with the bytes as they are. A file already there is refused and left alone (checked first, and
        // createNew refuses it again); a write that fails part way removes only its own partial file.
        if (await io.exists(path)) throw new Error('A file with this name already exists. No file was written.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        signal.throwIfAborted();
        try {
          await io.writeNew(path, bytes);
        } catch (error) {
          if (!isAlreadyExists(error)) { try { await io.removeIncomplete(path); } catch { /* never hide the write error */ } }
          throw error;
        }
        return;
      }
      // openExclusive must use createNew. It never truncates an existing file.
      // The writer removes only its own partial file when cancellation or I/O fails.
      await writeExclusiveBlob(
        file, () => io.openExclusive(path), () => io.removeIncomplete(path), signal,
      );
    },
  };
}
