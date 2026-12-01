/**
 * Pure rules for "Your drives and projects on your other devices" in the app (Pro; the server half and what may be kept
 * are in src/core/accountSync.ts). Tested in accountSyncRules.test.ts.
 *
 * - Out: the drives connected here and each project's title, counts and photo locations (drive links as they are; a path
 *   on this computer is marked with this device's name, so another device says where it is instead of guessing).
 * - In: projects kept with the account that this device does not have join Projects home (no cover: covers are never
 *   kept); a project both have takes the newer title and counts, and keeps this device's own cover.
 * - Reopen: a photo in a drive this device has not connected is not "missing": the project says "Connect Dropbox to open
 *   these photos". A path from another device goes through Relink (Find moved photos), never a guess.
 */
import { isCloudLink, parseCloudLink, type PhotoSourceKind } from '../../core/cloudPhotoSource';
import type { SyncDrive, SyncLocation, SyncProject } from '../../core/accountSync';
import type { V3FileLocation } from '../engine/locations';
import type { V3ProjectRecord, V3ProjectsState } from './projects';
import { DRIVES, SOURCE_NAME, type DriveKind } from './addSources';

/** The drives connected on this device, as kept with the account (a NAS: its address and user name, never the password). */
export function setupDrives(connected: readonly DriveKind[], nas: { url: string; username: string } | null): SyncDrive[] {
  return DRIVES.filter((kind) => connected.includes(kind)).flatMap((kind): SyncDrive[] => {
    if (kind === 'nas') return nas ? [{ kind, label: SOURCE_NAME.nas, folder: null, nas }] : [];
    return [{ kind, label: SOURCE_NAME[kind], folder: null, nas: null }];
  });
}

/** One project as kept with the account. `device` names this device for its own paths. */
export function toSyncProject(record: V3ProjectRecord, files: readonly V3FileLocation[], device: string, now: number): SyncProject {
  const locations: SyncLocation[] = files.map((file) => ({
    link: file.path, name: file.name, size: file.size, lastModified: file.lastModified, device: isCloudLink(file.path) ? null : device,
  }));
  return {
    id: record.id, title: record.title, createdAt: record.createdAt, lastUpdatedAt: record.lastUpdatedAt,
    photoCount: record.photoCount, picks: record.picks, edited: record.edited, locations, updatedAtMs: now,
  };
}

/** A kept project's photo locations, back in the shape this device's reopen reads. */
export const locationsFromSync = (project: SyncProject): V3FileLocation[] =>
  project.locations.map((l) => ({ path: l.link, name: l.name, size: l.size, lastModified: l.lastModified }));

/**
 * Projects kept with the account joined into this device's list. Returns the new state and the projects that arrived
 * or changed (their locations are written to this device's store by the caller). The open shoot is never switched.
 */
export function joinRemoteProjects(local: V3ProjectsState, remote: readonly SyncProject[]): { state: V3ProjectsState; arrived: SyncProject[] } {
  const byId = new Map(local.projects.map((p) => [p.id, p]));
  const arrived: SyncProject[] = [];
  const projects = [...local.projects];
  for (const r of remote) {
    const here = byId.get(r.id);
    if (!here) {
      arrived.push(r);
      projects.push({ id: r.id, title: r.title, createdAt: r.createdAt, lastUpdatedAt: r.lastUpdatedAt, photoCount: r.photoCount, picks: r.picks, edited: r.edited, cover: null });
    } else if (r.lastUpdatedAt > here.lastUpdatedAt && r.id !== local.activeId) {
      arrived.push(r);
      projects[projects.indexOf(here)] = { ...here, title: r.title, lastUpdatedAt: r.lastUpdatedAt, photoCount: r.photoCount, picks: r.picks, edited: r.edited };
    }
  }
  if (!arrived.length) return { state: local, arrived };
  projects.sort((a, b) => b.lastUpdatedAt - a.lastUpdatedAt);
  return { state: { ...local, projects }, arrived };
}

/** The drives a reopened project still needs on this device, in Settings order: "Connect Dropbox to open these photos". */
export function drivesToConnect(missing: readonly V3FileLocation[], connected: ReadonlySet<PhotoSourceKind>): DriveKind[] {
  const wanted = new Set<DriveKind>();
  for (const file of missing) {
    const link = parseCloudLink(file.path);
    if (link && !connected.has(link.kind)) wanted.add(link.kind);
  }
  return DRIVES.filter((kind) => wanted.has(kind));
}

/** This device's name for its own paths ("Windows computer", "Mac", "iPhone"…), unless the person named it. */
export function deviceName(userAgent: string, chosen: string | null): string {
  if (chosen && chosen.trim()) return chosen.trim().slice(0, 80);
  if (/iPhone/.test(userAgent)) return 'iPhone';
  if (/iPad/.test(userAgent)) return 'iPad';
  if (/Android/.test(userAgent)) return 'Android device';
  if (/Mac OS X|Macintosh/.test(userAgent)) return 'Mac';
  if (/Windows/.test(userAgent)) return 'Windows computer';
  return 'another device';
}
