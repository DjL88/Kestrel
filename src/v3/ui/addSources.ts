/**
 * Where photos can come from on Add (owner, 30 Nov: "Add from NAS/Dropbox/OneDrive/GoogleDrive etc."). Pure, tested.
 *
 * V2's place connectors (src/providers/cloudDriveConnectors.ts, webdavConnector.ts, sftpConnector.ts) only reach
 * InFlight's own folder in each service (the sync root, src/core/storageConnectors.ts), and the registered Dropbox,
 * Google Drive and OneDrive apps may only see what InFlight saved there. So none of them can read a person's photos
 * yet, and the cards say so plainly instead of offering a sign-in that leads nowhere. What does work today, read-only:
 * the service's synced folder on a computer (Add a folder), a NAS mounted as a drive, or the device's Files app on a
 * phone or tablet (where these services list themselves). Originals are never changed or moved.
 */
import type { TextKey } from './text';

export type SourceKind = 'nas' | 'dropbox' | 'onedrive' | 'googledrive';
export const SOURCES: readonly SourceKind[] = ['nas', 'dropbox', 'onedrive', 'googledrive'];

/** Product names are never translated. */
export const SOURCE_NAME: Record<SourceKind, string> = { nas: 'NAS', dropbox: 'Dropbox', onedrive: 'OneDrive', googledrive: 'Google Drive' };

export interface SourceCard {
  kind: SourceKind;
  /** What its button opens: the folder picker, or the file picker (which lists these services on phones and tablets). */
  action: 'folder' | 'files';
  /** Its button's word and tooltip. */
  button: TextKey;
  tip: TextKey;
  /** How to reach it today, in a few words ({name} is the service). */
  how: TextKey;
  /** What is not in this build yet, said plainly. */
  notYet: TextKey;
  /** Needs a sign-in? Never for what works today (the system's own folders and Files app). */
  signIn: false;
}

export function sourceCards(env: { canPickFolders: boolean }): SourceCard[] {
  return SOURCES.map((kind) => {
    const nas = kind === 'nas';
    const folder = env.canPickFolders;
    return {
      kind,
      action: folder ? 'folder' : 'files',
      button: folder ? 'srcChooseFolder' : 'srcPickPhotos',
      tip: folder ? (nas ? 'srcTipNasFolder' : 'srcTipCloudFolder') : 'srcTipFiles',
      how: folder ? (nas ? 'srcHowNasFolder' : 'srcHowCloudFolder') : (nas ? 'srcHowNasFiles' : 'srcHowCloudFiles'),
      notYet: nas ? 'srcNotYetNas' : 'srcNotYetCloud',
      signIn: false,
    };
  });
}
