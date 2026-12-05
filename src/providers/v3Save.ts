/**
 * Where InFlight V3 saves what it makes (exports, share files, videos). Originals are never written.
 *  - In a browser: an ordinary download through an `<a download>` link, as always.
 *  - In the desktop app: the system's own Save dialog for one file; for several, one folder question, then each file is
 *    written directly into that folder, never replacing an existing file.
 *  - In the phone and tablet apps (iOS, Android): the system's own Save dialog for every file (Files on iPhone and iPad,
 *    "Save to" on Android). Their web views have no download manager (Tauri registers no download handler, and Android's
 *    WebView ignores `<a download>`), so a download link there saved nothing while the receipt said it had. Cancelling
 *    one Save dialog stops asking: the rest of that save is listed as cancelled, never saved somewhere unasked.
 */
import { isAlreadyExists } from '../core/desktopExportFolder';
import { safeExportName, unusedExportName } from '../core/exportPlace';
import { chooseDesktopExportFolder, isDesktopApp, isMobileShell, saveWithDialog } from './desktopShell';

/** How long a download's object URL is kept before it is let go (the browser has copied it by then). */
const REVOKE_AFTER_MS = 60_000;

/**
 * How this device saves: `downloads` in a browser, `folder` in the desktop app (one folder question for several files),
 * `each` in the phone and tablet apps (the system's Save dialog for every file).
 */
export type SaveRoute = 'downloads' | 'folder' | 'each';
export const saveRoute = (): SaveRoute => (!isDesktopApp() ? 'downloads' : isMobileShell() ? 'each' : 'folder');

const desktopSaves = () => saveRoute() === 'folder';

/**
 * The receipt's words for a save that has no folder to name: a browser's downloads, or, in the phone and tablet apps,
 * the places the person chose in the system's Save dialog (the page is given an opaque link there, not a folder name).
 */
export const unnamedPlaceWords = (): 'savedToDownloads' | 'savedWhereChosen' =>
  (saveRoute() === 'each' ? 'savedWhereChosen' : 'savedToDownloads');

function download(blob: Blob, fileName: string): void {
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

/**
 * Where saved files went, for a receipt: `null` = handed to the browser as downloads (the page cannot know where the
 * browser put them); a string = the file or folder on this computer the app really wrote.
 */
export type SavedWhere = string | null;

/** Save one file. `saved: false` when the person cancelled the desktop Save dialog (nothing was written). */
export async function saveOneFile(blob: Blob, fileName: string): Promise<{ saved: false } | { saved: true; where: SavedWhere }> {
  const route = saveRoute();
  if (route === 'downloads') {
    download(blob, fileName);
    return { saved: true, where: null };
  }
  if (route === 'each') return await saveWithDialog(blob, safeExportName(fileName)) ? { saved: true, where: null } : { saved: false };
  let where: SavedWhere = null;
  const saved = await saveWithDialog(blob, fileName, false, undefined, { startInExports: true, onSaved: (path) => { where = path; } });
  return saved ? { saved: true, where } : { saved: false };
}

export interface SavingFiles {
  /** Save one file of the run. Resolves only once it was written (desktop) or handed to the browser; rejects in plain words when it could not be written. */
  save(blob: Blob, fileName: string, entryKey?: string): Promise<void>;
  /** The folder the files are written into on the desktop; null for browser downloads and for the phone apps' own Save dialogs. */
  readonly where: SavedWhere;
  /** True once the person cancelled a Save dialog (phone and tablet apps): the caller stops making the rest. */
  declined?(): boolean;
}

/** A job-local export identity: independent of names, delivery order and archive boundaries. */
export const engineSaveKey = (photoId: string, format: string): string => JSON.stringify(['engine', photoId, format]);

const downloads: SavingFiles = { save: async (blob, fileName) => { download(blob, fileName); }, where: null };

/**
 * Phone and tablet apps: each file through the system's own Save dialog, opened as a new, empty file (never over one
 * already there: `saveWithDialog`). Once the person cancels a dialog, no more are opened: every later file rejects as
 * cancelled, and `declined()` tells the caller to stop making them.
 */
function eachChosen(): SavingFiles {
  let declined = false;
  return {
    where: null,
    declined: () => declined,
    async save(blob, fileName) {
      if (declined) throw new Error('msgExportCancelled');
      if (!await saveWithDialog(blob, safeExportName(fileName))) {
        declined = true;
        throw new Error('msgExportCancelled');
      }
    },
  };
}

/**
 * The same save, but once the person cancels a Save dialog (phone and tablet apps) `stop` is called, so the job stops
 * making files nobody will be asked to place. A save that cannot be declined is returned as it is.
 */
export function stoppingOnDecline(saving: SavingFiles, stop: () => void): SavingFiles {
  const { declined } = saving;
  if (!declined) return saving;
  return {
    where: saving.where,
    declined,
    async save(blob, fileName, entryKey) {
      try {
        await saving.save(blob, fileName, entryKey);
      } catch (error) {
        if (declined()) stop();
        throw error;
      }
    },
  };
}

/** True where a saved file or folder can be shown in Finder or Explorer (the desktop app). */
export const canShowSaved = () => desktopSaves();

/** Show a saved file or folder in Finder or Explorer. False when it could not be shown (the file was still saved). */
export async function showSaved(path: string): Promise<boolean> {
  if (!desktopSaves() || !path) return false;
  try {
    const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
    await revealItemInDir(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Start a save of several files. On the desktop this asks once where they go; null when the person cancelled that
 * question (nothing will be written). In a browser each file is a download, with nothing asked.
 */
export async function startSavingFiles(): Promise<SavingFiles | null> {
  const route = saveRoute();
  if (route === 'downloads') return downloads;
  if (route === 'each') return eachChosen();
  const destination = await chooseDesktopExportFolder(undefined, { direct: true });
  if (!destination) return null;
  const used = new Set<string>();
  const signal = new AbortController().signal;
  return {
    where: destination.folder,
    async save(blob, fileName) {
      // An exclusive open is the collision check (including a file created since the picker closed).
      // Take the next bounded, safe name only on a collision, never on permission or disk errors.
      const safe = safeExportName(fileName);
      for (let attempt = 0; ; attempt += 1) {
        const name = unusedExportName(safe, used);
        try {
          await destination.save(new File([blob], name, { type: blob.type }), '', signal);
          return;
        } catch (error) {
          if (!isAlreadyExists(error) || attempt >= 99) throw error;
        }
      }
    },
  };
}
