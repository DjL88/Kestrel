/**
 * Where a project's photos live on this computer, as pure rules. Only the desktop app can say where a photo is (a browser
 * never gives a page a file's path), so only photos added there have a location. A location is a link to the original:
 * the original is never copied, moved or written. Reopening a project reads each photo from its recorded path; a photo
 * that is not there (or is a different file now) is listed as not found, and Relink looks for it by name and size in a
 * folder the person chooses. Only one file with the same name, size and time is attached by itself; anything less sure
 * is asked first, so the wrong file is never attached.
 */
import { photoKey } from './helpers';

export interface V3FileLocation {
  /** The original's absolute path on this computer. Never written to. */
  path: string;
  /** The path's last part (the file's name). */
  name: string;
  size: number;
  /** Last-modified time in ms when added (with name and size, the key its decisions are kept under); 0 when not known. */
  lastModified: number;
  /** The file's time on disk when it differs from `lastModified`: a relinked copy the person said is this photo. */
  diskModified?: number;
}

/** What the file system says about a path now (null when it is gone or cannot be read). */
export interface V3FileStat { size: number; lastModified: number }

/** FAT/exFAT cards and network shares round file times by up to two seconds (as V2's Reconnect allows). */
export const TIME_SLACK_MS = 2_000;

export const nameOfPath = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Stored locations read back: anything malformed is dropped. A project from before locations has none. */
export function sanitiseLocations(value: unknown): V3FileLocation[] {
  if (!Array.isArray(value)) return [];
  const out: V3FileLocation[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    if (typeof e.path !== 'string' || !e.path.trim() || !isCount(e.size) || !isCount(e.lastModified)) continue;
    const own = nameOfPath(e.path);
    if (!own) continue;
    // The path's own name; a relinked copy keeps the letter case it was added with (its decisions' key).
    const name = typeof e.name === 'string' && e.name.toLowerCase() === own.toLowerCase() ? e.name : own;
    const disk = isCount(e.diskModified) && e.diskModified !== e.lastModified ? { diskModified: Math.floor(e.diskModified) } : {};
    out.push({ path: e.path, name, size: Math.floor(e.size), lastModified: Math.floor(e.lastModified), ...disk });
  }
  return out;
}

/** The project's list with these files added: one entry per photo, a photo seen again at a new path moves there. */
export function rememberLocations(list: readonly V3FileLocation[], added: readonly V3FileLocation[]): V3FileLocation[] {
  const out = [...list];
  for (const file of added) {
    const key = photoKey(file);
    const at = out.findIndex((known) => known.path === file.path || photoKey(known) === key);
    if (at >= 0) out[at] = file; else out.push(file);
  }
  return out;
}

const sameTime = (a: number, b: number) => a > 0 && b > 0 && Math.abs(a - b) <= TIME_SLACK_MS;

/**
 * Reopening: each recorded path with what is there now (`stats[i]` for `list[i]`). The same size and time is the same
 * photo, kept with its recorded time so its decisions (keyed by name, size and time) come back. Anything else is not found.
 */
export function reopenPlan(list: readonly V3FileLocation[], stats: readonly (V3FileStat | null)[]): { found: V3FileLocation[]; missing: V3FileLocation[] } {
  const found: V3FileLocation[] = [];
  const missing: V3FileLocation[] = [];
  list.forEach((file, i) => {
    const now = stats[i];
    const time = file.diskModified ?? file.lastModified;
    if (now && now.size === file.size && (sameTime(now.lastModified, time) || (!time && !now.lastModified))) found.push(file);
    else missing.push(file);
  });
  return { found, missing };
}

export interface RelinkQuestion {
  missing: V3FileLocation;
  /** Files with the same name and size: the person chooses one or skips. */
  candidates: V3FileLocation[];
  /** 'time': one file, but its time differs or is not known. 'several': more than one file could be it. */
  reason: 'time' | 'several';
}

export interface RelinkResult {
  /** Sure: exactly one file with the same name, size and time, wanted by no other photo. */
  attach: { missing: V3FileLocation; file: V3FileLocation }[];
  /** Not sure: asked before anything is attached. */
  ask: RelinkQuestion[];
  /** No file with the same name and size. */
  notFound: V3FileLocation[];
}

/**
 * Match missing photos with files found in a chosen folder. A candidate must have the same name (any letter case) and
 * the same size; a different size is a different file and is never offered. `taken` are paths already used by a photo.
 */
export function matchRelink(missing: readonly V3FileLocation[], candidates: readonly V3FileLocation[], taken: ReadonlySet<string> = new Set()): RelinkResult {
  const byName = new Map<string, V3FileLocation[]>();
  for (const file of candidates) {
    if (taken.has(file.path)) continue;
    const key = `${file.name.toLowerCase()}|${file.size}`;
    byName.set(key, [...(byName.get(key) ?? []), file]);
  }
  const options = missing.map((file) => byName.get(`${file.name.toLowerCase()}|${file.size}`) ?? []);
  // How many missing photos could use each file: a file two photos could be is never attached to either by itself.
  const wanted = new Map<string, number>();
  for (const list of options) for (const file of list) wanted.set(file.path, (wanted.get(file.path) ?? 0) + 1);
  const result: RelinkResult = { attach: [], ask: [], notFound: [] };
  missing.forEach((file, i) => {
    const list = options[i];
    if (!list.length) { result.notFound.push(file); return; }
    if (list.length > 1 || (wanted.get(list[0].path) ?? 0) > 1) { result.ask.push({ missing: file, candidates: list, reason: 'several' }); return; }
    if (!sameTime(list[0].lastModified, file.lastModified)) { result.ask.push({ missing: file, candidates: list, reason: 'time' }); return; }
    result.attach.push({ missing: file, file: list[0] });
  });
  return result;
}

/**
 * The location a relinked photo takes: the new path, with the time it was added under kept as its identity (so its
 * decisions come back) and the new file's own time kept to recognise it on the next reopen.
 */
export function relinkedLocation(missing: V3FileLocation, file: V3FileLocation): V3FileLocation {
  const disk = file.lastModified !== missing.lastModified ? { diskModified: file.lastModified } : {};
  return { path: file.path, name: missing.name, size: missing.size, lastModified: missing.lastModified, ...disk };
}
