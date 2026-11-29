import { searchWords, type SubjectKind } from './subjectTags';
import { searchableEvidenceWords, type PhotoSearchEvidence } from './photoSearch';
import { createDemoShootState } from './cullingEngine';
import { LEGACY_SETTINGS, type ProjectSettings } from './projectSettings';
import type { CullingState, PhotoFrame } from './types';

export function createEmptyProject(
  id: string, title: string, options?: { keeperTarget?: number; settings?: ProjectSettings },
): CullingState {
  const empty = createDemoShootState(0);
  return {
    ...empty, shoot: { ...empty.shoot, id, title, sourceKind: 'local-files' },
    ...(options?.keeperTarget ? { keeperTarget: options.keeperTarget } : {}),
    ...(options?.settings ? { settings: options.settings } : {}),
  };
}

/** The id a new photo of one import is stored under: the import's id, then the photo's own id. The format is defined
 * here only; code that finds an import's photos uses isStoredForImport or importedFrameIds, never its own copy of it. */
export function storedFrameId(importId: string, frame: Pick<PhotoFrame, 'id'>): string {
  return `${importId}-${frame.id}`;
}

/** Whether a project photo's id is one this import gave out (storedFrameId). A removed photo the import brought back
 * keeps its old id, so it is not one of these: use importedFrameIds to find every photo an import added. */
export function isStoredForImport(importId: string, id: string): boolean {
  return id.startsWith(`${importId}-`);
}

/**
 * The removed photo each file brings back when it is added again, by its stableKey. A virtual copy shares its
 * original's key, so when both were removed the original comes back, not the copy; otherwise the last one wins.
 */
function revivableByKey(frames: readonly Pick<PhotoFrame, 'id' | 'stableKey' | 'removedAt' | 'virtualCopy'>[]): Map<string, string> {
  const byKey = new Map<string, string>();
  for (const frame of frames) if (frame.removedAt != null && frame.virtualCopy) byKey.set(frame.stableKey, frame.id);
  for (const frame of frames) if (frame.removedAt != null && !frame.virtualCopy) byKey.set(frame.stableKey, frame.id);
  return byKey;
}

/**
 * The id each incoming photo has in the project once appendProjectPhotos has added it, asked before or after it was
 * added: a photo removed earlier comes back under its old id, and any other new photo is stored under storedFrameId.
 * Without the project (it is not open here), only the new photos' ids can be known. The import passes only files that
 * were not already shown when it began; a file still shown names the photo already there, which this import did not add.
 */
export function importedFrameIds(
  project: Pick<CullingState, 'frames'> | null | undefined, incoming: readonly Pick<PhotoFrame, 'id' | 'stableKey'>[], importId: string,
): string[] {
  const frames = project?.frames ?? [];
  const ids = new Set(frames.map((frame) => frame.id));
  const shownByKey = new Map(frames.filter((frame) => frame.removedAt == null).map((frame) => [frame.stableKey, frame.id]));
  // The same choice appendProjectPhotos makes.
  const removedByKey = revivableByKey(frames);
  return incoming.map((frame) => {
    const stored = storedFrameId(importId, frame);
    if (ids.has(stored)) return stored;
    return shownByKey.get(frame.stableKey) ?? removedByKey.get(frame.stableKey) ?? stored;
  });
}

/**
 * Whether every one of these photos is in the project and shown. A removed photo an import brings back keeps its old
 * id, so being in the project is not enough: until the import's update lands it is still marked removed.
 */
export function photosShown(frames: readonly Pick<PhotoFrame, 'id' | 'removedAt'>[], ids: Iterable<string>): boolean {
  const shown = new Set(frames.filter((frame) => frame.removedAt == null).map((frame) => frame.id));
  for (const id of ids) if (!shown.has(id)) return false;
  return true;
}

/** Removal timestamps are optional, not booleans: 0 is a valid removed marker. */
export function appendProjectPhotos(
  project: CullingState, incoming: PhotoFrame[], importId: string,
  options: { sequenceBase?: number } = {},
): CullingState {
  const seen = new Set(project.frames.filter((frame) => frame.removedAt == null).map((frame) => frame.stableKey));
  // Adding a removed photo again brings it back as a fresh, unreviewed photo instead of silently doing nothing.
  const removedByKey = revivableByKey(project.frames);
  const revived = new Set<string>();
  const added: PhotoFrame[] = [];
  const sequenceStart = project.frames.reduce((max, frame) => Math.max(max, frame.sequenceIndex), 0);
  for (const frame of incoming) {
    if (seen.has(frame.stableKey)) continue;
    seen.add(frame.stableKey);
    const revivedId = removedByKey.get(frame.stableKey);
    if (revivedId) {
      revived.add(revivedId);
      continue;
    }
    added.push({
      ...frame,
      id: storedFrameId(importId, frame),
      // During out-of-order asynchronous imports, preserve the filename/camera
      // capture position rather than assigning a new number by I/O completion.
      // Other workflows keep the historical append-based numbering.
      sequenceIndex: Number.isSafeInteger(options.sequenceBase) &&
        Number.isSafeInteger(frame.sequenceIndex) && frame.sequenceIndex > 0 &&
        Number.isSafeInteger(options.sequenceBase! + frame.sequenceIndex)
        ? options.sequenceBase! + frame.sequenceIndex
        : sequenceStart + added.length + 1,
      burstGroupId: frame.burstGroupId ? `${frame.burstGroupId}-${importId}` : null,
    });
  }
  if (!added.length && !revived.size) return project;
  let frames = [...project.frames.map((frame) => {
    if (!revived.has(frame.id)) return frame;
    const { removedAt: _removedAt, ...kept } = frame;
    return { ...kept, decision: 'unreviewed' as const };
  }), ...added];
  if (options.sequenceBase !== undefined) {
    // Photos of one import arrive in the order they finish reading, but the library's own order is the order they
    // were shot: keep this import's photos sorted among themselves, in the places they already hold.
    const own = (frame: PhotoFrame) => isStoredForImport(importId, frame.id);
    const ordered = frames.filter(own).sort((a, b) => a.sequenceIndex - b.sequenceIndex);
    let next = 0;
    frames = frames.map((frame) => own(frame) ? ordered[next++] : frame);
  }
  return {
    ...project, frames,
    selectedFrameId: project.selectedFrameId ?? added[0]?.id ?? [...revived][0] ?? null,
    compareRightFrameId: project.compareRightFrameId ?? frames[1]?.id ?? null,
    shoot: {
      ...project.shoot,
      totalFrames: frames.length,
      lastUpdatedAt: Date.now(),
    },
  };
}

/**
 * Stored copies of local photos that only this project uses, and so can be freed when it is deleted.
 * A copy shared with another project (the same file added twice) is kept.
 */
export function unreferencedBlobKeys(project: CullingState, others: readonly CullingState[]): string[] {
  const used = new Set(others.flatMap((other) => other.frames.filter((frame) => frame.sourceKind === 'file').map((frame) => frame.stableKey)));
  return [...new Set(project.frames.filter((frame) => frame.sourceKind === 'file').map((frame) => frame.stableKey))]
    .filter((key) => !used.has(key));
}

export function setArchived(project: CullingState, archivedAt: number | undefined): CullingState {
  const { archivedAt: _previous, ...shoot } = project.shoot;
  return { ...project, shoot: archivedAt ? { ...shoot, archivedAt } : shoot };
}

/** A deleted project is kept this long in Recently deleted, then removed for good. */
export const TRASH_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** Delete puts a project in Recently deleted (a time), or takes it back out (undefined). Nothing else changes. */
export function setTrashed(project: CullingState, trashedAt: number | undefined): CullingState {
  const { trashedAt: _previous, ...shoot } = project.shoot;
  return { ...project, shoot: trashedAt ? { ...shoot, trashedAt } : shoot };
}

/** True once a deleted project has been kept for the full period, so it may now be removed for good. */
export function trashExpired(shoot: { trashedAt?: number }, now: number): boolean {
  return shoot.trashedAt !== undefined && now - shoot.trashedAt >= TRASH_KEEP_MS;
}

/**
 * A separate copy of a project under a new id and name: every photo, decision, rating, edit and format comes along.
 * Photo ids stay as they are, because edits, bursts and collages refer to them; they are unique within a project.
 * The stored photo copies are shared, not duplicated: they are kept while any project uses them (see
 * unreferencedBlobKeys), so deleting either project later leaves the other whole. Originals are never touched.
 * The copy starts in the main list (not archived or deleted) and is never the Quick edits bucket.
 */
export function duplicateProject(project: CullingState, id: string, title: string, now: number): CullingState {
  const copy = structuredClone(project);
  const { archivedAt: _archived, trashedAt: _trashed, inbox: _inbox, ...shoot } = copy.shoot;
  return { ...copy, shoot: { ...shoot, id, title, createdAt: now, lastUpdatedAt: now } };
}

/** Deleted projects are in neither list: they show only in Recently deleted. */
export function splitProjects<T extends { archivedAt?: number; trashedAt?: number }>(projects: readonly T[]): { active: T[]; archived: T[] } {
  const kept = projects.filter((project) => !project.trashedAt);
  return { active: kept.filter((project) => !project.archivedAt), archived: kept.filter((project) => project.archivedAt) };
}

export const INBOX_ID = 'quick-edits';

/** The bucket for quick edits. It has the helpers off, so a single photo opens as it is. */
export function createInboxProject(): CullingState {
  const project = createEmptyProject(INBOX_ID, 'Quick edits', { settings: LEGACY_SETTINGS });
  return { ...project, shoot: { ...project.shoot, inbox: true } };
}

/** Quick edits first, then the rest in the order given. */
export function inboxFirst<T extends { inbox?: boolean }>(projects: readonly T[]): T[] {
  return [...projects.filter((project) => project.inbox), ...projects.filter((project) => !project.inbox)];
}

export interface MoveResult { source: CullingState; target: CullingState; moved: number; skipped: number }

/**
 * Move photos from one project to another. Their choices, edits, masks and crops go with them. A photo and its virtual
 * copies always move together, and a photo whose file is already in the target stays where it is.
 */
export function moveFrames(source: CullingState, target: CullingState, frameIds: readonly string[], importId: string): MoveResult {
  const byId = new Map(source.frames.map((frame) => [frame.id, frame]));
  const groups = new Set<string>();
  for (const id of frameIds) {
    const frame = byId.get(id);
    if (frame && frame.removedAt == null) groups.add(frame.virtualCopy?.originalFrameId ?? frame.id);
  }
  const present = new Set(target.frames.filter((frame) => frame.removedAt == null).map((frame) => frame.stableKey));
  const moving: PhotoFrame[] = [];
  let skipped = 0;
  for (const originalId of groups) {
    const original = byId.get(originalId);
    if (!original) continue;
    if (present.has(original.stableKey)) { skipped += 1; continue; }
    moving.push(...source.frames.filter((frame) => frame.id === originalId || frame.virtualCopy?.originalFrameId === originalId));
  }
  if (!moving.length) return { source, target, moved: 0, skipped };

  const moved = new Set(moving.map((frame) => frame.id));
  const start = target.frames.reduce((max, frame) => Math.max(max, frame.sequenceIndex), 0);
  const renamed = moving.map((frame, index): PhotoFrame => ({
    ...frame,
    id: storedFrameId(importId, frame),
    sequenceIndex: start + index + 1,
    burstGroupId: frame.burstGroupId ? `${frame.burstGroupId}-${importId}` : null,
    virtualCopy: frame.virtualCopy ? { ...frame.virtualCopy, originalFrameId: storedFrameId(importId, { id: frame.virtualCopy.originalFrameId }) } : undefined,
  }));
  const targetFrames = [...target.frames, ...renamed];
  const sourceFrames = source.frames.filter((frame) => !moved.has(frame.id));
  const now = Date.now();
  const stillThere = (id: string | null) => (id && !moved.has(id) ? id : null);
  const firstLeft = sourceFrames.find((frame) => frame.removedAt == null)?.id ?? null;
  return {
    moved: renamed.length, skipped,
    target: { ...target, frames: targetFrames, selectedFrameId: target.selectedFrameId ?? renamed[0].id,
      shoot: { ...target.shoot, totalFrames: targetFrames.length, lastUpdatedAt: now } },
    // The history of flag changes points at photos that are no longer here, so it starts afresh.
    source: { ...source, frames: sourceFrames, selectedFrameId: stillThere(source.selectedFrameId) ?? firstLeft,
      compareRightFrameId: stillThere(source.compareRightFrameId), undoStack: [], redoStack: [],
      shoot: { ...source.shoot, totalFrames: sourceFrames.length, lastUpdatedAt: now } },
  };
}

export type ProjectSort = 'edited' | 'created' | 'name';

/** Lower-case text a project can be found by: its photos' file names, subject names and tags. */
export function projectSearchText(frames: readonly { filename: string; subjectNames?: string[]; tags?: string[]; subjectKind?: SubjectKind; stableKey?: string; searchEvidence?: PhotoSearchEvidence; removedAt?: number }[]): string {
  return frames.filter((frame) => frame.removedAt == null)
    .map((frame) => [frame.filename, ...searchWords(frame), ...searchableEvidenceWords(frame)].join(' ')).join('\n').toLowerCase();
}

/** Every word typed must appear in the project's title or one of its photos. Photo-only matches are reported so the list can say why. */
export function filterProjects<T extends { id: string; title: string }>(
  projects: readonly T[], query: string, photoText: Readonly<Record<string, string>>,
): { project: T; viaPhotos: boolean }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return projects.flatMap((project) => {
    if (!words.length) return [{ project, viaPhotos: false }];
    const title = project.title.toLowerCase();
    const photos = photoText[project.id] ?? '';
    if (!words.every((word) => title.includes(word) || photos.includes(word))) return [];
    return [{ project, viaPhotos: !words.every((word) => title.includes(word)) }];
  });
}

export function sortProjects<T extends { title: string; createdAt: number; lastUpdatedAt: number }>(projects: readonly T[], sort: ProjectSort): T[] {
  const by = {
    edited: (a: T, b: T) => b.lastUpdatedAt - a.lastUpdatedAt,
    created: (a: T, b: T) => b.createdAt - a.createdAt,
    name: (a: T, b: T) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }),
  }[sort];
  return [...projects].sort(by);
}

/**
 * A progressive import appends photos in batches so they can be seen and edited at once. Burst groups are only final
 * once every photo of the import is known (a burst can straddle two batches), so the final grouping is applied to the
 * photos of that import at the end. Decisions, ratings, edits and IDs are untouched.
 */
export function applyImportBursts(project: CullingState, finalFrames: readonly PhotoFrame[], importId: string): CullingState {
  const byKey = new Map(finalFrames.map((frame) => [frame.stableKey, frame]));
  let changed = false;
  const frames = project.frames.map((frame) => {
    if (!isStoredForImport(importId, frame.id)) return frame;
    const final = byKey.get(frame.stableKey);
    if (!final) return frame;
    const burstGroupId = final.burstGroupId ? `${final.burstGroupId}-${importId}` : null;
    if (frame.burstGroupId === burstGroupId && frame.burstIndex === final.burstIndex && frame.burstCount === final.burstCount) return frame;
    changed = true;
    return { ...frame, burstGroupId, burstIndex: final.burstIndex, burstCount: final.burstCount };
  });
  return changed ? { ...project, frames } : project;
}
