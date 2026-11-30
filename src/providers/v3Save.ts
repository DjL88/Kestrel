/**
 * Where InFlight V3 saves what it makes (exports, share files, videos, judge packs). Originals are never written.
 *  - In a browser, and in the phone and tablet shells: an ordinary download through an `<a download>` link, as always.
 *  - In the desktop app: the system's own Save dialog for one file; for several, one folder question, then each file is
 *    written into a new run folder inside it ("InFlight Exports/<run>", as V2 does), never replacing an existing file.
 */
import { safeExportName, unusedExportName } from '../core/exportPlace';
import { chooseDesktopExportFolder, isDesktopApp, isMobileShell, saveWithDialog } from './desktopShell';

/** How long a download's object URL is kept before it is let go (the browser has copied it by then). */
const REVOKE_AFTER_MS = 60_000;

const desktopSaves = () => isDesktopApp() && !isMobileShell();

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
  if (!desktopSaves()) {
    download(blob, fileName);
    return { saved: true, where: null };
  }
  let where: SavedWhere = null;
  const saved = await saveWithDialog(blob, fileName, false, undefined, { startInExports: true, onSaved: (path) => { where = path; } });
  return saved ? { saved: true, where } : { saved: false };
}

export interface SavingFiles {
  /** Save one file of the run. Resolves only once it was written (desktop) or handed to the browser; rejects in plain words when it could not be written. */
  save(blob: Blob, fileName: string): Promise<void>;
  /** The folder the files are written into on the desktop; null for browser downloads. */
  readonly where: SavedWhere;
}

const downloads: SavingFiles = { save: async (blob, fileName) => { download(blob, fileName); }, where: null };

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
  if (!desktopSaves()) return downloads;
  const destination = await chooseDesktopExportFolder();
  if (!destination) return null;
  const used = new Set<string>();
  const signal = new AbortController().signal;
  return {
    where: destination.folder,
    async save(blob, fileName) {
      // The callers already keep names apart; a name made safe for the disk could still meet another, so it is
      // numbered rather than refused. The file itself is always opened create-new, never over an existing one.
      const name = unusedExportName(safeExportName(fileName), used);
      await destination.save(new File([blob], name, { type: blob.type }), '', signal);
    },
  };
}
