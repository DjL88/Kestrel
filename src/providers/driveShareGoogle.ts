/**
 * Share this project on your Google Drive (owner decision, 1 Dec 2026): the calls. The project lives in a folder on the
 * person's own Drive, never on InFlight's servers. With the `drive.file` scope InFlight only sees the files it made.
 *
 * - `shareToDrive` makes the folder "InFlight – <name>", then `previews/`, `changes/` and the manifest, then uploads one
 *   preview per photo (made on this device by the engine's own export) and this device's first picks and stars.
 *   A photo that fails is reported and the rest carry on. Originals never go.
 * - `drivePeople` reads the folder's permissions, so the people list is Google's own.
 * - `inviteToDrive` asks Google to share the folder and send its own email. InFlight sends no email.
 * Every refusal is returned as a kind with Google's own message, so the screen can say whose rule it was.
 */
import {
  buildManifest, changesPath, driveRefusal, googleInviteRequest, inviteMessage, MANIFEST_FILE, peopleFromGoogle, PREVIEW_FOLDER,
  CHANGES_FOLDER, previewPath, roomSecretFrom, serialiseChanges, type ChoiceState, type DrivePerson, type DriveRefusal, type InviteAccess,
  type ManifestPhoto, type SharedFolderManifest,
} from '../core/driveCollab';
import { defaultPicksTransport, type PicksTransport } from './clientPicksClient';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export interface DriveDeps { token(): Promise<string>; fetchImpl?: FetchLike; random?(bytes: number): Uint8Array }

const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id';
const FOLDER = 'application/vnd.google-apps.folder';

export class DriveShareError extends Error {
  constructor(readonly refusal: DriveRefusal) { super(refusal.kind); }
}

async function call(deps: DriveDeps, url: string, init: RequestInit = {}): Promise<Response> {
  let token: string;
  try { token = await deps.token(); } catch { throw new DriveShareError({ kind: 'signIn', theirs: null }); }
  let response: Response;
  try {
    response = await (deps.fetchImpl ?? fetch)(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` }, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch { throw new DriveShareError({ kind: 'offline', theirs: null }); }
  if (!response.ok) throw new DriveShareError(driveRefusal('googledrive', response.status, await response.json().catch(() => null)));
  return response;
}

async function makeFolder(deps: DriveDeps, name: string, parent: string | null): Promise<string> {
  const response = await call(deps, `${DRIVE}?fields=id&supportsAllDrives=true`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }),
  });
  return (await response.json() as { id: string }).id;
}

/** One small file in one request (previews are well under Google's 5 MB limit for this kind of upload). */
async function upload(deps: DriveDeps, parent: string, name: string, body: Blob, mimeType: string): Promise<string> {
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ name, parents: [parent] })], { type: 'application/json' }));
  form.append('file', body.type === mimeType ? body : new Blob([body], { type: mimeType }));
  const response = await call(deps, UPLOAD, { method: 'POST', body: form });
  return (await response.json() as { id: string }).id;
}

const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
/** The folder's name on the drive, kept within Google's limit and free of characters that confuse other apps. */
export const folderName = (projectName: string) => `InFlight – ${projectName.replace(/[\u0000-\u001f/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Project'}`;

/** One photo to share: its key and name, and how to make its preview (with the preview's own size) on this device. */
export interface SharePhoto { key: string; name: string; preview: () => Promise<{ jpeg: Blob; width: number; height: number } | null> }
export interface ShareResult { folderId: string; manifest: SharedFolderManifest; uploaded: number; failed: string[] }

/**
 * The folder first, then each preview, then the project file last: it lists only the photos whose preview arrived, so
 * nobody opening the folder is promised a photo that isn't there.
 */
export async function shareToDrive(
  project: { projectId: string; name: string; createdBy: string; node: string; nowMs: number },
  photos: readonly SharePhoto[],
  choices: ChoiceState,
  onProgress: (done: number, total: number) => void,
  deps: DriveDeps,
  signal?: AbortSignal,
): Promise<ShareResult> {
  const room = roomSecretFrom((deps.random ?? randomBytes)(32));
  const folderId = await makeFolder(deps, folderName(project.name), null);
  const previews = await makeFolder(deps, PREVIEW_FOLDER, folderId);
  const changes = await makeFolder(deps, CHANGES_FOLDER, folderId);
  await upload(deps, changes, changesPath(project.node).slice(CHANGES_FOLDER.length + 1), new Blob([JSON.stringify(serialiseChanges(choices))]), 'application/json');
  const failed: string[] = [];
  const listed: ManifestPhoto[] = [];
  for (const [i, photo] of photos.entries()) {
    if (signal?.aborted) { failed.push(...photos.slice(i).map((p) => p.key)); break; }
    try {
      const made = await photo.preview();
      if (!made) throw new Error('no preview');
      await upload(deps, previews, previewPath(photo.key).slice(PREVIEW_FOLDER.length + 1), made.jpeg, 'image/jpeg');
      listed.push({ key: photo.key, name: photo.name, width: made.width, height: made.height });
    } catch (error) {
      // Signed out or offline stops the whole share; one photo's trouble does not.
      if (error instanceof DriveShareError && (error.refusal.kind === 'signIn' || error.refusal.kind === 'offline')) throw error;
      failed.push(photo.key);
    }
    onProgress(i + 1, photos.length);
  }
  const manifest = buildManifest({ projectId: project.projectId, name: project.name, createdAtMs: project.nowMs, createdBy: project.createdBy, room, locationKept: false, photos: listed });
  await upload(deps, folderId, MANIFEST_FILE, new Blob([JSON.stringify(manifest, null, 1)]), 'application/json');
  return { folderId, manifest, uploaded: listed.length, failed };
}

/** Who has access, from Google's own list for the folder. */
export async function drivePeople(folderId: string, deps: DriveDeps): Promise<DrivePerson[]> {
  const q = new URLSearchParams({ supportsAllDrives: 'true', fields: 'permissions(id,type,role,emailAddress,displayName,domain,deleted,pendingOwner)' });
  const response = await call(deps, `${DRIVE}/${encodeURIComponent(folderId)}/permissions?${q}`);
  return peopleFromGoogle((await response.json() as { permissions?: unknown }).permissions);
}

/** Google shares the folder and sends its own invitation email, with our short message in it. */
export async function inviteToDrive(folderId: string, email: string, access: InviteAccess, projectName: string, openLink: string, deps: DriveDeps): Promise<void> {
  let request;
  try { request = googleInviteRequest(folderId, email, access, inviteMessage(projectName, openLink)); }
  catch { throw new DriveShareError({ kind: 'badEmail', theirs: null }); }
  await call(deps, request.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request.body) });
}

// ---- Whether to offer it here ---------------------------------------------------------------------------------------

export type DriveShareStanding = 'hidden' | 'notPro' | 'ready';

/**
 * Hidden with no server, signed out, offline, or while the owner's `collaboration` switch is off (it is, in production).
 * A free account is told it is part of Pro. Nothing about the project is sent to ask this.
 */
export async function driveShareStanding(transport: PicksTransport = defaultPicksTransport, online = navigator.onLine !== false): Promise<DriveShareStanding> {
  if (!online) return 'hidden';
  try {
    const token = await transport.session();
    if (!token) return 'hidden';
    const answer = await transport.request('GET', '/v1/me/drive-collab/status', token);
    const body = answer.body as { available?: boolean; pro?: boolean } | null;
    if (answer.status !== 200 || !body?.available) return 'hidden';
    return body.pro ? 'ready' : 'notPro';
  } catch { return 'hidden'; }
}
