/**
 * V3 Projects home, as pure rules plus a small fail-soft store. A V3 project is one shoot: the session's photos while they
 * are open, and afterwards a short summary (name, counts, a small cover, when it was last edited). What the person decided
 * per photo is not kept here: the engine already keeps it (`engine/persistence.ts`, keyed by file), so adding the same
 * photos again brings every choice back. Nothing here holds a file, an original or full-size pixels.
 *
 * Reused from V2 by import: the hub's `Project` shape (so V3 cards and V2's hub describe a shoot the same way). The order
 * is V2's default hub order (core `sortProjects(…, 'edited')`), written out here because `core/projects.ts` also pulls in
 * the culling engine and its similarity model paths, which V3 must never reach (`src/v3/noModels.test.ts`).
 */
import type { RemovedProjectPhoto } from '../contract';
import type { Project } from '../../v2/ui/contract';

export interface V3ProjectRecord {
  id: string;
  title: string;
  createdAt: number;
  lastUpdatedAt: number;
  photoCount: number;
  picks: number;
  edited: number;
  /** A small JPEG data URL (at most COVER_EDGE px), or null. Never the original. */
  cover: string | null;
  removedPhotos?: RemovedProjectPhoto[];
}

/** A shoot taken off the list (V2's Recently deleted): kept for RECENTLY_DELETED_DAYS, then gone for good. */
export interface V3DeletedRecord extends V3ProjectRecord {
  deletedAt: number;
}

/** How the list is ordered (V2's hub sorts, the three a person uses): last edited, name, or newest shoot first. */
export type V3ProjectSort = 'edited' | 'name' | 'created';
export const PROJECT_SORTS: readonly V3ProjectSort[] = ['edited', 'name', 'created'];

export interface V3ProjectsState {
  projects: V3ProjectRecord[];
  /** The shoot the open photos belong to; null before anything has been added. */
  activeId: string | null;
  /** Recently deleted, newest first. Absent when empty. */
  deleted?: V3DeletedRecord[];
  /** The chosen order. Absent means 'edited' (V2's default). */
  sort?: V3ProjectSort;
}

export const PROJECTS_KEY = 'inflight-v3-projects';
export const COVER_EDGE = 240;
/** A cover larger than this (characters of data URL) is not kept, so the list never fills the browser's storage. */
export const COVER_MAX = 60_000;
const MAX_PROJECTS = 200;
/** V2's Recently deleted keeps a project this long. */
export const RECENTLY_DELETED_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export const EMPTY_PROJECTS: V3ProjectsState = { projects: [], activeId: null };

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

// The catalogue already coalesces files by this key; the removal list uses that same identity, only within a shoot.
const MAX_REMOVED_PHOTOS = 20_000;
function sanitiseRemovedPhotos(value: unknown): RemovedProjectPhoto[] {
  if (!Array.isArray(value)) return [];
  const out = new Map<string, RemovedProjectPhoto>();
  for (const row of value.slice(0, MAX_REMOVED_PHOTOS)) {
    if (!row || typeof row !== 'object') continue;
    const { key, name } = row;
    if (typeof key === 'string' && key && key.length <= 1024 && typeof name === 'string' && name && name.length <= 512) {
      out.set(key, { key, name });
    }
  }
  return [...out.values()];
}
export function changeRemovedPhotos(state: V3ProjectsState, id: string, added: RemovedProjectPhoto | null, restored: ReadonlySet<string>): V3ProjectsState | null {
  const project = state.projects.find((p) => p.id === id);
  if (!project) return null;
  const rows = (project.removedPhotos ?? []).filter(({ key }) => !restored.has(key));
  if (added && !rows.some(({ key }) => key === added.key)) rows.unshift(added);
  if (rows.length > MAX_REMOVED_PHOTOS || sanitiseRemovedPhotos(rows).length !== rows.length) return null;
  return { ...state, projects: state.projects.map((p) => p.id === id ? { ...p, removedPhotos: rows, ...(added ? { cover: null } : {}) } : p) };
}

function sanitiseRecord(value: unknown): V3ProjectRecord | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id || typeof r.title !== 'string') return null;
  if (!isCount(r.createdAt) || !isCount(r.lastUpdatedAt)) return null;
  const cover = typeof r.cover === 'string' && r.cover.startsWith('data:image/') && r.cover.length <= COVER_MAX ? r.cover : null;
  const removedPhotos = sanitiseRemovedPhotos(r.removedPhotos);
  return {
    ...(removedPhotos.length ? { removedPhotos } : {}),
    id: r.id, title: r.title.slice(0, 120), createdAt: r.createdAt, lastUpdatedAt: r.lastUpdatedAt,
    photoCount: isCount(r.photoCount) ? Math.floor(r.photoCount) : 0,
    picks: isCount(r.picks) ? Math.floor(r.picks) : 0,
    edited: isCount(r.edited) ? Math.floor(r.edited) : 0,
    cover,
  };
}

/** Whatever was stored, made safe: unknown or broken entries are dropped, never shown as code. */
export function sanitiseProjects(value: unknown): V3ProjectsState {
  if (!value || typeof value !== 'object') return EMPTY_PROJECTS;
  const v = value as { projects?: unknown; activeId?: unknown };
  const seen = new Set<string>();
  const projects = (Array.isArray(v.projects) ? v.projects : []).map(sanitiseRecord)
    .filter((r): r is V3ProjectRecord => r !== null && !seen.has(r.id) && (seen.add(r.id), true))
    .slice(0, MAX_PROJECTS);
  const activeId = typeof v.activeId === 'string' && projects.some((p) => p.id === v.activeId) ? v.activeId : null;
  const raw = (value as { deleted?: unknown }).deleted;
  const deleted = (Array.isArray(raw) ? raw : []).map((entry): V3DeletedRecord | null => {
    const record = sanitiseRecord(entry);
    const at = (entry as { deletedAt?: unknown } | null)?.deletedAt;
    if (!record || !isCount(at) || seen.has(record.id)) return null;
    seen.add(record.id);
    return { ...record, deletedAt: at };
  }).filter((r): r is V3DeletedRecord => r !== null).slice(0, MAX_PROJECTS);
  const sort = (value as { sort?: unknown }).sort;
  return {
    projects, activeId,
    ...(deleted.length ? { deleted } : {}),
    ...(sort !== 'edited' && PROJECT_SORTS.includes(sort as V3ProjectSort) ? { sort: sort as V3ProjectSort } : {}),
  };
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const local = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

/** Fails soft: without storage (private window) V3 still works, it just does not list past shoots. */
export function readProjects(store: Store | null = local()): V3ProjectsState {
  try { return sanitiseProjects(JSON.parse(store?.getItem(PROJECTS_KEY) ?? 'null')); } catch { return EMPTY_PROJECTS; }
}

export function writeProjects(state: V3ProjectsState, store: Store | null = local()): boolean {
  try { store?.setItem(PROJECTS_KEY, JSON.stringify(state)); return Boolean(store); } catch {
    // Full storage: try once more without covers, so names and counts are still kept.
    try { store?.setItem(PROJECTS_KEY, JSON.stringify({ ...state, projects: state.projects.map((p) => ({ ...p, cover: null })) })); return Boolean(store); } catch { return false; }
  }
}

export function newProjectId(now: number, random: () => number = Math.random): string {
  return `v3-${now.toString(36)}-${Math.floor(random() * 1e9).toString(36)}`;
}

/** Adds a new empty shoot and makes it the active one. */
export function createProject(state: V3ProjectsState, id: string, title: string, now: number): V3ProjectsState {
  const record: V3ProjectRecord = { id, title: title.trim() || title, createdAt: now, lastUpdatedAt: now, photoCount: 0, picks: 0, edited: 0, cover: null };
  return { ...state, projects: [record, ...state.projects.filter((p) => p.id !== id)].slice(0, MAX_PROJECTS), activeId: id };
}

export interface SessionSummary { photoCount: number; picks: number; edited: number }

/**
 * The open session, written into its project. Only a real change moves "last edited"; a summary equal to the stored one
 * returns the same state object, so nothing is written again. An empty session never wipes a shoot's counts (Forget
 * and New close the photos, they do not undo the work).
 */
export function recordSession(state: V3ProjectsState, summary: SessionSummary, now: number, removedLoaded = false): V3ProjectsState {
  const id = state.activeId;
  if (!id || (summary.photoCount <= 0 && !removedLoaded)) return state;
  const at = state.projects.findIndex((p) => p.id === id);
  if (at < 0) return state;
  const before = state.projects[at];
  if (before.photoCount === summary.photoCount && before.picks === summary.picks && before.edited === summary.edited) return state;
  const projects = [...state.projects];
  projects[at] = { ...before, ...summary, lastUpdatedAt: now };
  return { ...state, projects };
}

export function setCover(state: V3ProjectsState, id: string, cover: string | null): V3ProjectsState {
  const safe = cover && cover.startsWith('data:image/') && cover.length <= COVER_MAX ? cover : null;
  if (!safe) return state;
  return { ...state, projects: state.projects.map((p) => (p.id === id ? { ...p, cover: safe } : p)) };
}

export function renameProject(state: V3ProjectsState, id: string, title: string, now: number): V3ProjectsState {
  const name = title.trim().slice(0, 120);
  if (!name) return state;
  return { ...state, projects: state.projects.map((p) => (p.id === id ? { ...p, title: name, lastUpdatedAt: now } : p)) };
}

const withDeleted = (state: V3ProjectsState, deleted: V3DeletedRecord[]): V3ProjectsState => {
  const rest: V3ProjectsState = { ...state };
  delete rest.deleted;
  return deleted.length ? { ...rest, deleted } : rest;
};

/**
 * Takes a shoot off the list into Recently deleted (V2's hub), where it can be restored for 30 days. Never touches
 * photos, originals or the choices the engine keeps per file.
 */
export function removeProject(state: V3ProjectsState, id: string, now: number): V3ProjectsState {
  const record = state.projects.find((p) => p.id === id);
  if (!record) return state;
  return withDeleted(
    { ...state, projects: state.projects.filter((p) => p.id !== id), activeId: state.activeId === id ? null : state.activeId },
    [{ ...record, deletedAt: now }, ...(state.deleted ?? []).filter((p) => p.id !== id)].slice(0, MAX_PROJECTS),
  );
}

/** Back on the list as it was (name, counts, cover). Not opened: the person opens it when they want it. */
export function restoreProject(state: V3ProjectsState, id: string): V3ProjectsState {
  const found = (state.deleted ?? []).find((p) => p.id === id);
  if (!found) return state;
  const record: V3ProjectRecord = { ...found };
  delete (record as Partial<V3DeletedRecord>).deletedAt;
  return withDeleted({ ...state, projects: [record, ...state.projects.filter((p) => p.id !== id)].slice(0, MAX_PROJECTS) },
    (state.deleted ?? []).filter((p) => p.id !== id));
}

/** Gone for good now (asked first): the summary only. Photos, originals and per-file choices are never touched. */
export function purgeProject(state: V3ProjectsState, id: string): V3ProjectsState {
  if (!(state.deleted ?? []).some((p) => p.id === id)) return state;
  return withDeleted(state, (state.deleted ?? []).filter((p) => p.id !== id));
}

/** Recently deleted shoots 30 days old, gone; `gone` names them so their kept photo locations can go too. */
export function purgeExpired(state: V3ProjectsState, now: number): { state: V3ProjectsState; gone: string[] } {
  const all = state.deleted ?? [];
  const keep = all.filter((p) => now - p.deletedAt < RECENTLY_DELETED_DAYS * DAY_MS);
  if (keep.length === all.length) return { state, gone: [] };
  return { state: withDeleted(state, keep), gone: all.filter((p) => !keep.includes(p)).map((p) => p.id) };
}

/** Whole days left before a Recently deleted shoot goes for good (at least 1 while it is still listed). */
export function daysLeft(record: Pick<V3DeletedRecord, 'deletedAt'>, now: number): number {
  return Math.max(1, Math.ceil((record.deletedAt + RECENTLY_DELETED_DAYS * DAY_MS - now) / DAY_MS));
}

export function setSort(state: V3ProjectsState, sort: V3ProjectSort): V3ProjectsState {
  if (!PROJECT_SORTS.includes(sort) || (state.sort ?? 'edited') === sort) return state;
  const rest: V3ProjectsState = { ...state };
  delete rest.sort;
  return sort === 'edited' ? rest : { ...rest, sort };
}

export function setActive(state: V3ProjectsState, id: string | null): V3ProjectsState {
  if (id !== null && !state.projects.some((p) => p.id === id)) return state;
  return state.activeId === id ? state : { ...state, activeId: id };
}

/**
 * The list in the chosen order, as V2's hub (core `sortProjects`): most recently edited first by default, else by name
 * (the session's language's order, numbers as numbers) or newest shoot first. Ties put the most recently edited first.
 */
export function orderedProjects(state: V3ProjectsState, language?: string): V3ProjectRecord[] {
  const byEdited = (a: V3ProjectRecord, b: V3ProjectRecord) => b.lastUpdatedAt - a.lastUpdatedAt;
  const sort = state.sort ?? 'edited';
  if (sort === 'name') {
    let collator: Intl.Collator;
    try { collator = new Intl.Collator(language, { numeric: true, sensitivity: 'base' }); } catch { collator = new Intl.Collator(undefined, { numeric: true }); }
    return [...state.projects].sort((a, b) => collator.compare(a.title, b.title) || byEdited(a, b));
  }
  if (sort === 'created') return [...state.projects].sort((a, b) => b.createdAt - a.createdAt || byEdited(a, b));
  return [...state.projects].sort(byEdited);
}

/** The shoot Carry on opens: the most recently edited, whatever order the list shows. */
export function carryOnTarget(state: V3ProjectsState): V3ProjectRecord | null {
  return [...state.projects].sort((a, b) => b.lastUpdatedAt - a.lastUpdatedAt)[0] ?? null;
}

/**
 * What opening a project does. The open shoot goes straight to Choose. Any other shoot needs its photos again (a browser
 * cannot reopen files by itself), so its choices come back as they are added.
 */
export function openAction(state: V3ProjectsState, id: string, photosOpen: number): 'choose' | 'readd' {
  return state.activeId === id && photosOpen > 0 ? 'choose' : 'readd';
}

/** A V3 shoot in V2's hub shape, so both describe a project the same way. */
export function toV2Project(record: V3ProjectRecord, editedText: string): Project {
  return {
    id: record.id, name: record.title, updatedAt: editedText, coverUrl: record.cover ?? '',
    photoCount: record.photoCount, flaggedCount: record.picks, localCopyStatus: 'offline-ready', folderPath: '',
    progress: { shown: record.photoCount, toReview: Math.max(0, record.photoCount - record.picks), edited: record.edited },
  };
}

/** "today", "yesterday", "3 days ago" in the session's language; a date after a week. */
export function editedWhen(at: number, now: number, language: string): string {
  const day = 24 * 60 * 60 * 1000;
  const startOf = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const days = Math.round((startOf(now) - startOf(at)) / day);
  try {
    if (days >= 0 && days < 7) return new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(-days, 'day');
    return new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', year: 'numeric' }).format(at);
  } catch {
    return new Date(at).toDateString();
  }
}

export function shortDate(at: number, language: string): string {
  try { return new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short' }).format(at); } catch { return new Date(at).toDateString(); }
}

/**
 * The Carry on card's name for the open shoot (owner, 30 Nov: "Image / project name for the Carry on with…"): the
 * project's own name, else the first photo's file name.
 */
export function carryOnName(record: Pick<V3ProjectRecord, 'title'> | null, firstPhoto: { name: string } | null): string {
  return record?.title.trim() || firstPhoto?.name || '';
}

/** Fold a name for searching: letter case and accents ignored ("cafe" finds "Café"), runs of spaces made one. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/\s+/g, ' ').trim();

/** Projects home › Search projects: every word typed must appear in the name, in any order. Empty keeps them all. */
export function searchProjects<P extends { title: string }>(list: readonly P[], query: string): P[] {
  const words = fold(query).split(' ').filter(Boolean);
  if (!words.length) return [...list];
  return list.filter((record) => { const name = fold(record.title); return words.every((word) => name.includes(word)); });
}
