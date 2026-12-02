/**
 * Collaboration on the person's own drive (owner decision, 1 Dec 2026). Pure: no network, no browser, no clock.
 *
 * A shared project lives in a folder on the owner's Google Drive or OneDrive/SharePoint, never on InFlight's servers.
 * The drive is the source of truth and decides who may do what: InFlight reads the drive's own permissions and never
 * keeps a permission list of its own. Invitations are sent by Google or Microsoft. A small relay forwards live cursors
 * and changes between people who have the project open, and stores nothing.
 *
 * This file is the one place that says:
 * - how a drive permission becomes what a person may do here (writer → edit and pick, commenter → pick and comment,
 *   reader → view only), and how a provider's refusal is said in plain words;
 * - what the shared folder holds (the manifest, previews and one changes file per person and device);
 * - how two people's choices merge (a last-writer-wins map with hybrid clocks: the same answer on every device,
 *   whatever order the changes arrive in, online or offline);
 * - the relay's messages, checked field by field so nothing else can ride along.
 *
 * Originals never go to the drive. Previews are at most 2048 px and carry no location unless the person chooses.
 */
import { sha256Plain } from './sha256';

// ---- Who may do what --------------------------------------------------------------------------------------------

export type DriveProvider = 'googledrive' | 'onedrive';
/** What a person may do in a shared project, read from the drive. */
export type DriveAccess = 'owner' | 'edit' | 'pick' | 'view';
export type DriveAction = 'view' | 'comment' | 'pick' | 'edit' | 'invite';

const ACTIONS: Record<DriveAccess, readonly DriveAction[]> = {
  owner: ['view', 'comment', 'pick', 'edit', 'invite'],
  // Writers may try to invite; the drive itself refuses if its owner or organisation does not allow it.
  edit: ['view', 'comment', 'pick', 'edit', 'invite'],
  pick: ['view', 'comment', 'pick'],
  view: ['view'],
};
const RANK: Record<DriveAccess, number> = { view: 0, pick: 1, edit: 2, owner: 3 };

export const driveAccessCan = (access: DriveAccess | null, action: DriveAction) => access !== null && ACTIONS[access].includes(action);
export const strongerAccess = (a: DriveAccess | null, b: DriveAccess | null): DriveAccess | null =>
  a === null ? b : b === null ? a : RANK[a] >= RANK[b] ? a : b;

/** Plain words for each level, as the share sheet and the people list say them. */
export const ACCESS_WORDS: Record<DriveAccess, string> = {
  owner: 'Owner',
  edit: 'Can edit and pick',
  pick: 'Can pick and comment',
  view: 'Can view',
};

/** Google Drive roles (v3 `permissions` resource). Shared-drive managers count as owners here. */
export function accessFromGoogleRole(role: unknown): DriveAccess | null {
  switch (role) {
    case 'owner': case 'organizer': return 'owner';
    case 'fileOrganizer': case 'writer': return 'edit';
    case 'commenter': return 'pick';
    case 'reader': return 'view';
    default: return null;
  }
}

/** Microsoft Graph driveItem permission roles. OneDrive has no commenter role. */
export function accessFromGraphRoles(roles: unknown): DriveAccess | null {
  if (!Array.isArray(roles)) return null;
  let best: DriveAccess | null = null;
  for (const role of roles) {
    const access = role === 'owner' || role === 'sp.owner' ? 'owner' : role === 'write' || role === 'sp.member' ? 'edit' : role === 'read' ? 'view' : null;
    best = strongerAccess(best, access);
  }
  return best;
}

/**
 * The signed-in person's own access to the shared folder, from Google's `files.get?fields=capabilities,ownedByMe`.
 * This is the authoritative answer: it already counts group, domain and shared-drive membership.
 */
export function accessFromGoogleCapabilities(file: { ownedByMe?: unknown; capabilities?: Record<string, unknown> }): DriveAccess | null {
  const c = file.capabilities ?? {};
  if (file.ownedByMe === true || c.canDeleteChildren === true) return 'owner';
  if (c.canAddChildren === true || c.canEdit === true) return 'edit';
  if (c.canComment === true) return 'pick';
  if (c.canListChildren === true || c.canDownload === true) return 'view';
  return null;
}

export type DrivePersonKind = 'person' | 'group' | 'organisation' | 'anyone-with-link';
export interface DrivePerson {
  /** The drive's permission id: used to change or remove this person through the drive. */
  permissionId: string;
  name: string;
  email: string | null;
  /** SHA-256 of the lower-cased address: matches an InFlight account's email hash, so the relay can name people. */
  emailHash: string | null;
  access: DriveAccess;
  kind: DrivePersonKind;
  /** Invited but not yet accepted (Graph), or an ownership transfer waiting (Google). */
  pending: boolean;
}

export const emailHashFor = (email: string) => sha256Plain(new TextEncoder().encode(email.trim().toLowerCase()));

const clean = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() ? value.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : null;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/;
const cleanEmail = (value: unknown) => { const v = clean(value, 254)?.toLowerCase() ?? null; return v && EMAIL.test(v) ? v : null; };

function person(permissionId: unknown, name: unknown, email: unknown, access: DriveAccess | null, kind: DrivePersonKind, pending: boolean): DrivePerson | null {
  const id = clean(permissionId, 200);
  if (!id || !access) return null;
  const address = cleanEmail(email);
  const fallback = kind === 'anyone-with-link' ? 'Anyone with the link' : kind === 'organisation' ? 'Everyone in the organisation' : address ?? 'Someone';
  return { permissionId: id, name: clean(name, 80) ?? fallback, email: address, emailHash: address ? emailHashFor(address) : null, access, kind, pending };
}

/** People with access, from Google's `permissions.list` (fields: id,type,role,emailAddress,displayName,domain,deleted,pendingOwner). */
export function peopleFromGoogle(permissions: unknown): DrivePerson[] {
  if (!Array.isArray(permissions)) return [];
  const out: DrivePerson[] = [];
  for (const p of permissions as Record<string, unknown>[]) {
    if (!p || typeof p !== 'object' || p.deleted === true) continue;
    const kind: DrivePersonKind = p.type === 'user' ? 'person' : p.type === 'group' ? 'group' : p.type === 'domain' ? 'organisation' : p.type === 'anyone' ? 'anyone-with-link' : 'person';
    const name = kind === 'organisation' ? (clean(p.domain, 120) ?? p.displayName) : p.displayName;
    const found = person(p.id, name, p.emailAddress, accessFromGoogleRole(p.role), kind, p.pendingOwner === true);
    if (found) out.push(found);
  }
  return out;
}

/** People with access, from Graph `GET /drives/{drive}/items/{item}/permissions`. Expired links are left out. */
export function peopleFromGraph(permissions: unknown, nowMs: number): DrivePerson[] {
  if (!Array.isArray(permissions)) return [];
  const out: DrivePerson[] = [];
  for (const p of permissions as Record<string, unknown>[]) {
    if (!p || typeof p !== 'object') continue;
    const expires = typeof p.expirationDateTime === 'string' ? Date.parse(p.expirationDateTime) : NaN;
    if (Number.isFinite(expires) && expires <= nowMs) continue;
    const access = accessFromGraphRoles(p.roles);
    const link = p.link as Record<string, unknown> | undefined;
    const granted = (p.grantedToV2 ?? {}) as Record<string, Record<string, unknown> | undefined>;
    const invitation = p.invitation as Record<string, unknown> | undefined;
    if (link && (link.scope === 'anonymous' || link.scope === 'organization') && !granted.user) {
      const found = person(p.id, null, null, access, link.scope === 'anonymous' ? 'anyone-with-link' : 'organisation', false);
      if (found) out.push(found);
      continue;
    }
    const who = granted.user ?? granted.siteUser ?? granted.group ?? granted.siteGroup;
    const kind: DrivePersonKind = granted.group || granted.siteGroup ? 'group' : 'person';
    const email = who?.email ?? who?.loginName ?? invitation?.email;
    const pending = !who && !!invitation;
    // Links shared with named people list each of them instead of one nameless entry.
    const named = !who && !invitation && Array.isArray(p.grantedToIdentitiesV2);
    const found = named ? null : person(p.id, who?.displayName, email, access, kind, pending);
    if (found) out.push(found);
    if (named) {
      for (const identity of p.grantedToIdentitiesV2 as Record<string, Record<string, unknown> | undefined>[]) {
        const u = identity?.user ?? identity?.siteUser;
        const each = u ? person(`${String(p.id)}:${String(u.id ?? u.email ?? '')}`, u.displayName, u.email ?? u.loginName, access, 'person', false) : null;
        if (each) out.push(each);
      }
    }
  }
  return out;
}

/**
 * What the drive lets this InFlight account (known by its email hash) do, from the people list. A group or organisation
 * entry cannot be resolved without asking the drive, so it gives nothing here: unknown stays unknown, never "editor".
 */
export function accessForEmailHash(people: readonly DrivePerson[], emailHash: string | null): DriveAccess | null {
  if (!emailHash) return null;
  let best: DriveAccess | null = null;
  for (const p of people) if (p.kind === 'person' && !p.pending && p.emailHash === emailHash) best = strongerAccess(best, p.access);
  return best;
}

// ---- Invitations (sent by Google or Microsoft, never by InFlight) -------------------------------------------------

export type InviteAccess = Exclude<DriveAccess, 'owner'>;

/** What the share sheet offers. OneDrive has no commenter role, so "pick and comment" is Google Drive only. */
export const inviteChoices = (provider: DriveProvider): InviteAccess[] => (provider === 'googledrive' ? ['edit', 'pick', 'view'] : ['edit', 'view']);

const GOOGLE_ROLE: Record<InviteAccess, string> = { edit: 'writer', pick: 'commenter', view: 'reader' };
const GRAPH_ROLE: Record<InviteAccess, string> = { edit: 'write', pick: 'read', view: 'read' };

/** Kept short: Google and Microsoft put it in their own email, under their own heading. */
export function inviteMessage(projectName: string, openLink: string): string {
  const name = clean(projectName, 120) ?? 'a project';
  return `I've shared "${name}" with you in InFlight. Open it here: ${openLink}\nYour photos stay on your computer; this folder holds previews and edits only.`;
}

export interface DriveRequest { method: 'POST'; url: string; body: Record<string, unknown> }

/** Drive `permissions.create` with Google's own notification email. */
export function googleInviteRequest(folderId: string, email: string, access: InviteAccess, message: string): DriveRequest {
  const address = cleanEmail(email);
  if (!address) throw new Error('INVALID_EMAIL');
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(folderId)) throw new Error('INVALID_FOLDER');
  const q = new URLSearchParams({ sendNotificationEmail: 'true', emailMessage: message.slice(0, 1000), supportsAllDrives: 'true', fields: 'id,role,type,emailAddress,displayName' });
  return { method: 'POST', url: `https://www.googleapis.com/drive/v3/files/${folderId}/permissions?${q}`, body: { type: 'user', role: GOOGLE_ROLE[access], emailAddress: address } };
}

/** Graph `POST /drives/{drive}/items/{item}/invite` with Microsoft's own invitation email. */
export function graphInviteRequest(driveId: string, itemId: string, emails: readonly string[], access: InviteAccess, message: string): DriveRequest {
  const recipients = emails.map(cleanEmail);
  if (!recipients.length || recipients.some((e) => !e)) throw new Error('INVALID_EMAIL');
  if (![driveId, itemId].every((id) => /^[A-Za-z0-9!_.-]{1,200}$/.test(id))) throw new Error('INVALID_FOLDER');
  if (access === 'pick') throw new Error('NOT_OFFERED');
  return {
    method: 'POST',
    url: `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(itemId)}/invite`,
    body: { recipients: recipients.map((email) => ({ email })), message: message.slice(0, 2000), requireSignIn: true, sendInvitation: true, roles: [GRAPH_ROLE[access]] },
  };
}

/** Why a drive said no, as a kind the screen turns into words, with the provider's own message when it gave one. */
export type DriveRefusalKind = 'signIn' | 'organisation' | 'rateLimit' | 'notAllowed' | 'notFound' | 'offline' | 'badEmail' | 'failed';
export interface DriveRefusal { kind: DriveRefusalKind; theirs: string | null; status?: number }

/**
 * Organisation rules (external sharing off, data loss prevention, conditional access) are enforced by Google or
 * Microsoft, so the kind says whose rule it was and their own message is passed on.
 */
export function driveRefusal(_provider: DriveProvider, status: number, body: unknown): DriveRefusal {
  const err = ((body as Record<string, unknown> | null)?.error ?? {}) as Record<string, unknown>;
  const theirs = clean(err.message, 300);
  const reasons = new Set<string>();
  if (typeof err.code === 'string') reasons.add(err.code);
  if (Array.isArray(err.errors)) for (const e of err.errors as Record<string, unknown>[]) if (typeof e?.reason === 'string') reasons.add(e.reason);
  const inner = err.innerError as Record<string, unknown> | undefined;
  if (typeof inner?.code === 'string') reasons.add(inner.code);
  const has = (...codes: string[]) => codes.some((c) => reasons.has(c));
  const kind: DriveRefusalKind =
    status === 401 || has('InvalidAuthenticationToken', 'authError', 'InteractionRequired') ? 'signIn'
    : has('shareOutNotPermitted', 'shareInNotPermitted', 'cannotShareTeamDriveWithNonGoogleAccounts', 'teamDrivesSharingRestrictionNotAllowed', 'invalidSharingRequest', 'notAllowed', 'accessRestricted') ? 'organisation'
    : has('sharingRateLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded', 'activityLimitReached', 'quotaLimitReached') || status === 429 ? 'rateLimit'
    : has('insufficientFilePermissions', 'accessDenied', 'forbidden') || status === 403 ? 'notAllowed'
    : status === 404 || has('notFound', 'itemNotFound') ? 'notFound'
    : 'failed';
  return { kind, theirs, status };
}

/** A refusal in plain British English (logs, tests and the control plane; the app uses its own translated words). */
export function explainDriveRefusal(provider: DriveProvider, status: number, body: unknown): string {
  const who = provider === 'googledrive' ? 'Google' : 'Microsoft';
  const { kind, theirs } = driveRefusal(provider, status, body);
  const said = theirs ? ` ${who} said: "${theirs}"` : '';
  switch (kind) {
    case 'signIn': return `${who} needs you to sign in again before sharing.${said}`;
    case 'organisation': return `Your organisation's ${who} settings don't allow this share, for example sharing outside the organisation. Ask whoever manages your ${who} account.${said}`;
    case 'rateLimit': return `${who} is limiting how many shares can be sent just now. Try again in a little while.${said}`;
    case 'notAllowed': return `${who} says you can't share this folder. Only people the folder's owner allows can invite others.${said}`;
    case 'notFound': return `${who} can't find the shared folder. It may have been moved, deleted or unshared.${said}`;
    default: return `${who} didn't share the folder (error ${status}).${said}`;
  }
}

// ---- What the shared folder holds ---------------------------------------------------------------------------------

export const MANIFEST_FILE = 'inflight-project.json';
export const PREVIEW_FOLDER = 'previews';
export const CHANGES_FOLDER = 'changes';
export const PREVIEW_MAX_EDGE = 2048;
export const MANIFEST_LIMITS = { photos: 5_000, name: 120, room: 43 } as const;

/** A photo key: the SHA-256 of the engine's own key (as account sync), never a file name. */
const PHOTO_KEY = /^[a-f0-9]{64}$/;
const ROOM = /^[A-Za-z0-9_-]{43}$/;
const NODE = /^[A-Za-z0-9_-]{8,40}$/;
export const isPhotoKey = (value: unknown): value is string => typeof value === 'string' && PHOTO_KEY.test(value);
export const isRoomSecret = (value: unknown): value is string => typeof value === 'string' && ROOM.test(value);

export interface ManifestPhoto { key: string; name: string; width: number; height: number }
export interface SharedFolderManifest {
  format: 'inflight-shared-project';
  version: 1;
  projectId: string;
  name: string;
  createdAtMs: number;
  /** Display name only; who owns the folder is the drive's answer, not ours. */
  createdBy: string;
  /** 32 random bytes, base64url. Only people who can read this folder know it, so only they can join the live room. */
  room: string;
  previewMaxEdge: number;
  /** Whether previews keep their location. Off unless the owner chose it. */
  locationKept: boolean;
  photos: ManifestPhoto[];
}

export const previewPath = (key: string) => { if (!isPhotoKey(key)) throw new Error('INVALID_PHOTO_KEY'); return `${PREVIEW_FOLDER}/${key}.jpg`; };
/** One file per person and device, so two people never write the same file and the drive never has to merge. */
export const changesPath = (node: string) => { if (!NODE.test(node)) throw new Error('INVALID_NODE'); return `${CHANGES_FOLDER}/${node}.json`; };

export function roomSecretFrom(random: Uint8Array): string {
  if (random.length !== 32) throw new Error('ROOM_NEEDS_32_BYTES');
  let binary = '';
  for (const b of random) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const dimension = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= PREVIEW_MAX_EDGE ? v : null);

/** Reads a manifest from the drive. Anything unexpected is dropped; a manifest that cannot be trusted gives null. */
export function parseManifest(value: unknown): SharedFolderManifest | null {
  const m = value as Record<string, unknown> | null;
  if (!m || typeof m !== 'object' || m.format !== 'inflight-shared-project' || m.version !== 1) return null;
  const projectId = clean(m.projectId, 80);
  const name = clean(m.name, MANIFEST_LIMITS.name);
  if (!projectId || !/^[A-Za-z0-9_-]{1,80}$/.test(projectId) || !name || !isRoomSecret(m.room)) return null;
  const photos: ManifestPhoto[] = [];
  const seen = new Set<string>();
  for (const p of (Array.isArray(m.photos) ? m.photos : []) as Record<string, unknown>[]) {
    if (photos.length >= MANIFEST_LIMITS.photos) break;
    const width = dimension(p?.width); const height = dimension(p?.height);
    if (!p || !isPhotoKey(p.key) || seen.has(p.key) || !width || !height) continue;
    seen.add(p.key);
    photos.push({ key: p.key, name: clean(p.name, 200) ?? 'Photo', width, height });
  }
  const created = typeof m.createdAtMs === 'number' && Number.isFinite(m.createdAtMs) && m.createdAtMs > 0 ? Math.floor(m.createdAtMs) : 0;
  return { format: 'inflight-shared-project', version: 1, projectId, name, createdAtMs: created, createdBy: clean(m.createdBy, 80) ?? '', room: m.room as string,
    previewMaxEdge: PREVIEW_MAX_EDGE, locationKept: m.locationKept === true, photos };
}

export function buildManifest(input: Omit<SharedFolderManifest, 'format' | 'version' | 'previewMaxEdge'>): SharedFolderManifest {
  const built = parseManifest({ ...input, format: 'inflight-shared-project', version: 1 });
  if (!built) throw new Error('INVALID_MANIFEST');
  if (built.photos.length !== input.photos.length) throw new Error('INVALID_MANIFEST_PHOTOS');
  return built;
}

/** A preview's size: the long edge is at most 2048 px and never enlarged. */
export function previewSize(width: number, height: number): { width: number; height: number } {
  if (!(width > 0 && height > 0)) throw new Error('INVALID_SIZE');
  const scale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// ---- Choices and how they merge -----------------------------------------------------------------------------------

/** Hybrid logical clock stamp: wall time, a counter for the same millisecond, and the device that made it. */
export interface Stamp { t: number; c: number; n: string }

export function compareStamps(a: Stamp, b: Stamp): number {
  return a.t - b.t || a.c - b.c || (a.n < b.n ? -1 : a.n > b.n ? 1 : 0);
}

/** The next stamp on this device: never behind anything it has already made or seen, even if the clock went back. */
export function nextStamp(last: Stamp | null, nowMs: number, node: string): Stamp {
  const t = Math.max(Math.floor(nowMs), last?.t ?? 0);
  return { t, c: last && t === last.t ? last.c + 1 : 0, n: node };
}

/** After seeing someone else's stamp, so this device's next change sorts after it. */
export function observeStamp(last: Stamp | null, seen: Stamp, node: string): Stamp {
  return !last || seen.t > last.t || (seen.t === last.t && seen.c > last.c) ? { t: seen.t, c: seen.c, n: node } : last;
}

const MAX_SKEW_MS = 24 * 3600_000;
function parseStamp(value: unknown, nowMs: number | null): Stamp | null {
  const s = value as Record<string, unknown> | null;
  if (!s || typeof s.t !== 'number' || typeof s.c !== 'number' || typeof s.n !== 'string') return null;
  if (!Number.isSafeInteger(s.t) || s.t <= 0 || !Number.isSafeInteger(s.c) || s.c < 0 || s.c > 1e6 || !NODE.test(s.n)) return null;
  // A stamp a day in the future would win every merge for a day: refuse it rather than let a bad clock take over.
  if (nowMs !== null && s.t > nowMs + MAX_SKEW_MS) return null;
  return { t: s.t, c: s.c, n: s.n };
}

export type Pick = 'pick' | 'reject' | null;
export type ChoiceValue = number | boolean | string | null;
/** `stars`, `pick`, `subject`, `comment` or `recipe.<slider>`. */
export type ChoiceField = string;
export interface ChoiceEntry { v: ChoiceValue; s: Stamp }
export type PhotoChoices = Record<ChoiceField, ChoiceEntry>;
export type ChoiceState = Record<string, PhotoChoices>;

const RECIPE_FIELD = /^recipe\.[A-Za-z][A-Za-z0-9_]{0,40}$/;
export const FIELD_ACTION = (field: string): DriveAction | null =>
  field === 'stars' || field === 'pick' ? 'pick' : field === 'comment' ? 'comment' : field === 'subject' || RECIPE_FIELD.test(field) ? 'edit' : null;

/** A value as it may be kept for this field, or undefined when it is not allowed. */
export function cleanChoice(field: string, value: unknown): ChoiceValue | undefined {
  if (value === null) return FIELD_ACTION(field) ? null : undefined;
  if (field === 'stars') return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 5 ? value : undefined;
  if (field === 'pick') return value === 'pick' || value === 'reject' ? value : undefined;
  if (field === 'subject') return clean(value, 120) ?? undefined;
  if (field === 'comment') return clean(value, 1000) ?? undefined;
  if (RECIPE_FIELD.test(field)) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') return value.length <= 60 && !/^data:/i.test(value) ? value : undefined;
  }
  return undefined;
}

/** One change. Returns the state unchanged when an equal or newer change is already there. */
export function applyChoice(state: ChoiceState, photo: string, field: string, value: unknown, stamp: Stamp): ChoiceState {
  const v = cleanChoice(field, value);
  if (!isPhotoKey(photo) || v === undefined) return state;
  const kept = state[photo]?.[field];
  if (kept && compareStamps(kept.s, stamp) >= 0) return state;
  return { ...state, [photo]: { ...state[photo], [field]: { v, s: stamp } } };
}

/** Commutative, associative and idempotent: every device reaches the same choices from the same changes. */
export function mergeChoices(a: ChoiceState, b: ChoiceState): ChoiceState {
  let out = a;
  for (const [photo, fields] of Object.entries(b)) for (const [field, entry] of Object.entries(fields)) out = applyChoice(out, photo, field, entry.v, entry.s);
  return out;
}

/**
 * A changes file read from the drive, cleaned field by field. `access` is the drive's answer for whoever wrote the
 * file; changes they were not allowed to make are dropped, so a viewer's file can never change a recipe.
 */
export function parseChanges(value: unknown, access: DriveAccess | null, nowMs: number): ChoiceState {
  const doc = value as Record<string, unknown> | null;
  if (!doc || doc.format !== 'inflight-changes' || doc.version !== 1 || !doc.photos || typeof doc.photos !== 'object') return {};
  let out: ChoiceState = {};
  for (const [photo, fields] of Object.entries(doc.photos as Record<string, unknown>)) {
    if (!isPhotoKey(photo) || !fields || typeof fields !== 'object') continue;
    for (const [field, entry] of Object.entries(fields as Record<string, Record<string, unknown>>)) {
      const action = FIELD_ACTION(field);
      const stamp = parseStamp(entry?.s, nowMs);
      if (!action || !stamp || !driveAccessCan(access, action)) continue;
      out = applyChoice(out, photo, field, entry.v, stamp);
    }
  }
  return out;
}

export const serialiseChanges = (state: ChoiceState) => ({ format: 'inflight-changes', version: 1, photos: state });

/**
 * Google Drive commenters can't add files to the folder, so their picks and comments are kept the way Drive lets a
 * commenter keep anything: as a comment on the manifest, in this form. Drive still says who wrote each comment.
 */
export const COMMENT_PREFIX = 'inflight-changes:v1 ';
export const COMMENT_MAX_CHARS = 4_000;
export function changesComment(state: ChoiceState): string {
  const text = COMMENT_PREFIX + JSON.stringify(state);
  if (text.length > COMMENT_MAX_CHARS) throw new Error('COMMENT_TOO_LONG');
  return text;
}
export function parseChangesComment(text: unknown, access: DriveAccess | null, nowMs: number): ChoiceState {
  if (typeof text !== 'string' || !text.startsWith(COMMENT_PREFIX) || text.length > COMMENT_MAX_CHARS) return {};
  try { return parseChanges(serialiseChanges(JSON.parse(text.slice(COMMENT_PREFIX.length)) as ChoiceState), access, nowMs); } catch { return {}; }
}

export interface PhotoView { stars: number | null; pick: Pick; subject: string | null; recipe: Record<string, number | boolean | string> }
export function photoView(state: ChoiceState, photo: string): PhotoView {
  const fields = state[photo] ?? {};
  const recipe: PhotoView['recipe'] = {};
  for (const [field, entry] of Object.entries(fields)) if (field.startsWith('recipe.') && entry.v !== null) recipe[field.slice(7)] = entry.v as number | boolean | string;
  const stars = fields.stars?.v; const pick = fields.pick?.v; const subject = fields.subject?.v;
  return { stars: typeof stars === 'number' ? stars : null, pick: pick === 'pick' || pick === 'reject' ? pick : null, subject: typeof subject === 'string' ? subject : null, recipe };
}

// ---- The relay's messages -----------------------------------------------------------------------------------------

export const RELAY_PATH = '/v1/relay';
export const RELAY_LIMITS = { messageBytes: 8_192, peersPerRoom: 50, messagesPerSecond: 40, idleMs: 120_000 } as const;

export interface PhotoPointMsg { x: number; y: number }
export type ClientMessage =
  | { t: 'join'; token: string; room: string; name: string; node: string }
  | { t: 'cursor'; photo: string | null; point: PhotoPointMsg | null }
  | { t: 'change'; photo: string; field: string; value: ChoiceValue; s: Stamp }
  | { t: 'ping' };

export interface RelayPeer { id: string; name: string; emailHash: string; node: string }
export type RelayMessage =
  | { t: 'welcome'; you: string; peers: RelayPeer[] }
  | { t: 'joined'; peer: RelayPeer }
  | { t: 'left'; id: string }
  | { t: 'cursor'; from: string; photo: string | null; point: PhotoPointMsg | null }
  | { t: 'change'; from: string; photo: string; field: string; value: ChoiceValue; s: Stamp }
  | { t: 'pong' }
  | { t: 'error'; code: string; message: string };

const unit = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
function parsePoint(v: unknown): PhotoPointMsg | null | undefined {
  if (v === null) return null;
  const p = v as Record<string, unknown> | undefined;
  return p && unit(p.x) && unit(p.y) ? { x: p.x as number, y: p.y as number } : undefined;
}
function parseJsonText(text: string): Record<string, unknown> | null {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > RELAY_LIMITS.messageBytes) return null;
  try { const v = JSON.parse(text) as unknown; return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null; } catch { return null; }
}

/** What the relay accepts from an app. Anything else is refused, so nothing but these fields is ever forwarded. */
export function parseClientMessage(text: string, nowMs: number): ClientMessage | null {
  const m = parseJsonText(text);
  if (!m) return null;
  switch (m.t) {
    case 'join': {
      const name = clean(m.name, 80);
      if (typeof m.token !== 'string' || m.token.length > 4096 || !isRoomSecret(m.room) || !name || typeof m.node !== 'string' || !NODE.test(m.node)) return null;
      return { t: 'join', token: m.token, room: m.room, name, node: m.node };
    }
    case 'cursor': {
      const point = parsePoint(m.point);
      if (point === undefined || !(m.photo === null || isPhotoKey(m.photo))) return null;
      return { t: 'cursor', photo: m.photo as string | null, point: m.photo === null ? null : point };
    }
    case 'change': {
      const s = parseStamp(m.s, nowMs);
      const field = typeof m.field === 'string' ? m.field : '';
      const value = cleanChoice(field, m.value);
      if (!s || !isPhotoKey(m.photo) || !FIELD_ACTION(field) || value === undefined) return null;
      return { t: 'change', photo: m.photo, field, value, s };
    }
    case 'ping': return { t: 'ping' };
    default: return null;
  }
}

/** What the app accepts from the relay. */
export function parseRelayMessage(text: string, nowMs: number): RelayMessage | null {
  const m = parseJsonText(text);
  if (!m) return null;
  const peer = (v: unknown): RelayPeer | null => {
    const p = v as Record<string, unknown> | null;
    const name = clean(p?.name, 80);
    return p && typeof p.id === 'string' && /^[A-Za-z0-9_-]{6,40}$/.test(p.id) && name && typeof p.emailHash === 'string' && /^[a-f0-9]{64}$/.test(p.emailHash) && typeof p.node === 'string' && NODE.test(p.node)
      ? { id: p.id, name, emailHash: p.emailHash, node: p.node } : null;
  };
  const from = typeof m.from === 'string' && /^[A-Za-z0-9_-]{6,40}$/.test(m.from) ? m.from : null;
  switch (m.t) {
    case 'welcome': {
      if (typeof m.you !== 'string' || !Array.isArray(m.peers)) return null;
      const peers = m.peers.map(peer).filter((p): p is RelayPeer => !!p);
      return { t: 'welcome', you: m.you, peers };
    }
    case 'joined': { const p = peer(m.peer); return p ? { t: 'joined', peer: p } : null; }
    case 'left': return typeof m.id === 'string' ? { t: 'left', id: m.id } : null;
    case 'cursor': {
      const c = parseClientMessage(JSON.stringify({ ...m, t: 'cursor' }), nowMs);
      return from && c?.t === 'cursor' ? { ...c, from } : null;
    }
    case 'change': {
      const c = parseClientMessage(JSON.stringify({ ...m, t: 'change' }), nowMs);
      return from && c?.t === 'change' ? { ...c, from } : null;
    }
    case 'pong': return { t: 'pong' };
    case 'error': return { t: 'error', code: clean(m.code, 40) ?? 'ERROR', message: clean(m.message, 300) ?? 'The live connection stopped.' };
    default: return null;
  }
}

/**
 * How someone in the room is shown. The relay vouches for the InFlight account (its email hash); the drive says what
 * that person may do and what they are called. Someone the drive does not list is shown by the name they gave, marked
 * as not on the drive's list, and their changes are not applied.
 */
export interface PresenceLabel { name: string; onDrive: boolean; access: DriveAccess | null }
export function presenceLabel(peer: RelayPeer, people: readonly DrivePerson[]): PresenceLabel {
  const listed = people.find((p) => p.kind === 'person' && p.emailHash === peer.emailHash && !p.pending);
  const access = accessForEmailHash(people, peer.emailHash);
  return listed ? { name: listed.name, onDrive: true, access } : { name: `${peer.name} (not on the drive's list)`, onDrive: false, access: null };
}

/** Whether a live change from this person should be applied here. */
export const acceptsLiveChange = (access: DriveAccess | null, field: string) => { const a = FIELD_ACTION(field); return !!a && driveAccessCan(access, a); };

// ---- The same person on another device ---------------------------------------------------------------------------

/**
 * Finding your own shared-folder projects from a second device signed in to the same Google account: `drive.file`
 * covers files this app created for that account, so a query for the manifests lists exactly InFlight's projects.
 */
export function googleOwnProjectsQuery(pageToken?: string): string {
  const q = new URLSearchParams({
    q: `name = '${MANIFEST_FILE}' and trashed = false`,
    fields: 'nextPageToken,files(id,parents,modifiedTime)',
    pageSize: '100', spaces: 'drive', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
  });
  if (pageToken) q.set('pageToken', pageToken);
  return `https://www.googleapis.com/drive/v3/files?${q}`;
}

/** OneDrive: the projects live under InFlight's own folder in the person's drive. */
export const graphOwnProjectsUrl = (folder = 'InFlight') =>
  `https://graph.microsoft.com/v1.0/me/drive/root:/${encodeURIComponent(folder)}:/children?$select=id,name,folder,lastModifiedDateTime&$top=200`;

/**
 * What this device can do with a project from the drive. Originals never travel: with none of them here, it opens on
 * previews and says so; with some reachable (the same drive or NAS folder), it offers to relink, never silently.
 */
export type OpenHere = { kind: 'originals'; } | { kind: 'some-originals'; here: number; missing: number } | { kind: 'previews-only'; missing: number };
export function openHere(photos: readonly ManifestPhoto[], reachable: ReadonlySet<string>): OpenHere {
  const here = photos.filter((p) => reachable.has(p.key)).length;
  const missing = photos.length - here;
  return missing === 0 ? { kind: 'originals' } : here === 0 ? { kind: 'previews-only', missing } : { kind: 'some-originals', here, missing };
}

export function openHereWords(state: OpenHere): string {
  if (state.kind === 'originals') return 'All the originals are on this device.';
  const n = (count: number) => `${count} photo${count === 1 ? '' : 's'}`;
  if (state.kind === 'previews-only') return `The originals are on another device. You can pick, star and edit here on previews; export from the device that has the originals. (${n(state.missing)})`;
  return `${n(state.here)} found on this device. ${n(state.missing)} ${state.missing === 1 ? 'is' : 'are'} on another device and show as previews. Find them with Relink if they're reachable from here.`;
}
