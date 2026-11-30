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
}

export interface V3ProjectsState {
  projects: V3ProjectRecord[];
  /** The shoot the open photos belong to; null before anything has been added. */
  activeId: string | null;
}

export const PROJECTS_KEY = 'inflight-v3-projects';
export const COVER_EDGE = 240;
/** A cover larger than this (characters of data URL) is not kept, so the list never fills the browser's storage. */
export const COVER_MAX = 60_000;
const MAX_PROJECTS = 200;

export const EMPTY_PROJECTS: V3ProjectsState = { projects: [], activeId: null };

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

function sanitiseRecord(value: unknown): V3ProjectRecord | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id || typeof r.title !== 'string') return null;
  if (!isCount(r.createdAt) || !isCount(r.lastUpdatedAt)) return null;
  const cover = typeof r.cover === 'string' && r.cover.startsWith('data:image/') && r.cover.length <= COVER_MAX ? r.cover : null;
  return {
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
  return { projects, activeId };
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
  return { projects: [record, ...state.projects.filter((p) => p.id !== id)].slice(0, MAX_PROJECTS), activeId: id };
}

export interface SessionSummary { photoCount: number; picks: number; edited: number }

/**
 * The open session, written into its project. Only a real change moves "last edited"; a summary equal to the stored one
 * returns the same state object, so nothing is written again. An empty session never wipes a shoot's counts (Forget
 * and New close the photos, they do not undo the work).
 */
export function recordSession(state: V3ProjectsState, summary: SessionSummary, now: number): V3ProjectsState {
  const id = state.activeId;
  if (!id || summary.photoCount <= 0) return state;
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

/** Takes a shoot off the list. Never touches photos, originals or the choices the engine keeps per file. */
export function removeProject(state: V3ProjectsState, id: string): V3ProjectsState {
  return { projects: state.projects.filter((p) => p.id !== id), activeId: state.activeId === id ? null : state.activeId };
}

export function setActive(state: V3ProjectsState, id: string | null): V3ProjectsState {
  if (id !== null && !state.projects.some((p) => p.id === id)) return state;
  return state.activeId === id ? state : { ...state, activeId: id };
}

/** Most recently edited first, as V2's hub (core `sortProjects`, 'edited'). */
export function orderedProjects(state: V3ProjectsState): V3ProjectRecord[] {
  return [...state.projects].sort((a, b) => b.lastUpdatedAt - a.lastUpdatedAt);
}

/** The shoot Carry on opens: the most recently edited. */
export function carryOnTarget(state: V3ProjectsState): V3ProjectRecord | null {
  return orderedProjects(state)[0] ?? null;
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
