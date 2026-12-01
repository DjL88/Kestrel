/**
 * Where photos can come from on Add (owner, 30 Nov: "Add from NAS/Dropbox/OneDrive/GoogleDrive etc."). Pure, tested.
 *
 * Dropbox and OneDrive: sign in (read only), look through folders and choose photos, opened where they are
 * (src/providers/cloudPhotoSources.ts). That needs this build to be registered with the service; where it is not, or in
 * the phone app, the card says so plainly instead of offering a sign-in that leads nowhere. Google Drive and a NAS over
 * the network are not in this build yet. What works everywhere, read only: the service's synced folder on a computer
 * (Add a folder), a NAS mounted as a drive, or the device's Files app on a phone or tablet. Originals are never changed
 * or moved.
 */
import type { PhotoSourceKind } from '../../core/cloudPhotoSource';
import type { TextKey } from './text';

/** Where a Dropbox or OneDrive sign-in stands on this device. */
export type CloudSourceState = 'unregistered' | 'phoneApp' | 'signedOut' | 'signedIn';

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
  /** What is not in this build yet, or where the sign-in stands, said plainly. */
  notYet: TextKey;
  /** Dropbox and OneDrive: the service to sign in to and look through, when this build can. */
  cloud: { kind: PhotoSourceKind; state: CloudSourceState } | null;
}

const CLOUD_NOTE: Record<CloudSourceState, TextKey> = { unregistered: 'srcNotRegistered', phoneApp: 'srcPhoneApp', signedOut: 'srcTipSignIn', signedIn: 'srcSignedIn' };

export function sourceCards(env: { canPickFolders: boolean; cloud?: Partial<Record<PhotoSourceKind, CloudSourceState>> }): SourceCard[] {
  return SOURCES.map((kind) => {
    const nas = kind === 'nas';
    const folder = env.canPickFolders;
    return {
      kind,
      action: folder ? 'folder' : 'files',
      button: folder ? 'srcChooseFolder' : 'srcPickPhotos',
      tip: folder ? (nas ? 'srcTipNasFolder' : 'srcTipCloudFolder') : 'srcTipFiles',
      how: folder ? (nas ? 'srcHowNasFolder' : 'srcHowCloudFolder') : (nas ? 'srcHowNasFiles' : 'srcHowCloudFiles'),
      notYet: nas ? 'srcNotYetNas' : (kind === 'dropbox' || kind === 'onedrive') ? CLOUD_NOTE[env.cloud?.[kind] ?? 'unregistered'] : 'srcNotYetCloud',
      cloud: (kind === 'dropbox' || kind === 'onedrive') ? { kind, state: env.cloud?.[kind] ?? 'unregistered' } : null,
    };
  });
}
