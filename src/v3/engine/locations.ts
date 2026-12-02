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

const sameTime = (a: number, b: number) => a > 0 && b > 0 && Math.abs(a - b) <= TIME_SLACK_MS;
/** The time the file has on disk: a relinked copy's own time, otherwise the time it was added with. */
const diskTime = (file: V3FileLocation) => file.diskModified ?? file.lastModified;
const sameDiskTime = (a: number, b: number) => sameTime(a, b) || (!a && !b);

/**
 * Whether what is at a photo's path now is still that photo: the same size and the same time on disk (with the slack
 * cards and shares need). Reopening, and every read of a linked original, ask this; a different file is never shown.
 */
export const sameFileNow = (file: V3FileLocation, now: V3FileStat | null): boolean =>
  !!now && now.size === file.size && sameDiskTime(now.lastModified, diskTime(file));

/**
 * Add new locations; an ordinary import cannot move a known original just by matching its metadata.
 * Never give a path and disk timestamp to two identities. A replacement at the same path with a different
 * timestamp may still be recorded next to the missing original.
 */
export function rememberLocations(list: readonly V3FileLocation[], added: readonly V3FileLocation[]): V3FileLocation[] {
  const out = [...list];
  for (const file of added) keepLocation(out, file);
  return out;
}

function keepLocation(out: V3FileLocation[], file: V3FileLocation, movedFrom?: string): void {
  const key = photoKey(file);
  const owner = out.find((known) => known.path === file.path && photoKey(known) !== key && sameDiskTime(diskTime(known), diskTime(file)));
  if (owner) return;
  const at = out.findIndex((known) => photoKey(known) === key);
  if (at < 0) out.push(file);
  // Do not let a new source with the same name, size and timestamp take over the recorded original.
  else if (movedFrom !== undefined && out[at].path === movedFrom) out[at] = file;
}

/** What a project keeps on the desktop app: where its photos are, and the photos dropped in, which have no path. */
export interface V3ProjectFiles {
  files: V3FileLocation[];
  /** Keys (name, size, time) of photos dropped in: a drop gives no path, so these cannot be reopened and are counted. */
  dropped: string[];
}

/** A project's record with these photos added: the linked ones remembered, the dropped ones counted once each. */
export function rememberAdded(entry: V3ProjectFiles, added: readonly V3FileLocation[], droppedKeys: readonly string[]): V3ProjectFiles {
  return withLocations(entry, rememberLocations(entry.files, added), droppedKeys);
}

/** Only the dedicated Find moved photos flow may change a photo's path, and only from the path it looked up. */
export function rememberRelinked(entry: V3ProjectFiles, pairs: readonly { missing: V3FileLocation; file: V3FileLocation }[]): V3ProjectFiles {
  const files = [...entry.files];
  for (const { missing, file } of pairs) keepLocation(files, relinkedLocation(missing, file), missing.path);
  return withLocations(entry, files, []);
}

function withLocations(entry: V3ProjectFiles, files: V3FileLocation[], droppedKeys: readonly string[]): V3ProjectFiles {
  const linked = new Set(files.map(photoKey));
  const dropped = [...new Set([...entry.dropped, ...droppedKeys])].filter((key) => !linked.has(key));
  return { files, dropped };
}

/**
 * Photos dropped in, as photos to look for: a drop gives no path, but its key holds the name, size and time, which is
 * what Find moved photos matches on. Their path is empty until the person chooses the folder they are in; a key that
 * does not read as name, size and time is left out. So a project of dropped photos reopens with one folder choice, not
 * by adding every photo again.
 */
export function droppedAsMissing(dropped: readonly string[]): V3FileLocation[] {
  const out: V3FileLocation[] = [];
  for (const key of dropped) {
    // The name may hold "|" itself: the size and time are the last two parts.
    const parts = key.split('|');
    if (parts.length < 3) continue;
    const lastModified = Number(parts.pop()), size = Number(parts.pop()), name = parts.join('|');
    if (!name || !isCount(size) || !isCount(lastModified)) continue;
    out.push({ path: '', name, size: Math.floor(size), lastModified: Math.floor(lastModified) });
  }
  return out;
}

/** Stored dropped-in keys read back: anything that is not a string is dropped. */
export const sanitiseDropped = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.filter((key): key is string => typeof key === 'string' && key.length > 0))] : [];

/**
 * Reopening: each recorded path with what is there now (`stats[i]` for `list[i]`). The same size and time is the same
 * photo, kept with its recorded time so its decisions (keyed by name, size and time) come back. Anything else is not found.
 */
export function reopenPlan(list: readonly V3FileLocation[], stats: readonly (V3FileStat | null)[]): { found: V3FileLocation[]; missing: V3FileLocation[] } {
  const found: V3FileLocation[] = [];
  const missing: V3FileLocation[] = [];
  list.forEach((file, i) => (sameFileNow(file, stats[i] ?? null) ? found : missing).push(file));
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
 * The paths Relink must not offer: those of the photos that are here. A missing photo's own recorded path is not taken
 * (a disk reconnected, or a card put back, has the very file at the very path).
 */
export function pathsInUse(list: readonly V3FileLocation[], missing: readonly V3FileLocation[]): Set<string> {
  const gone = new Set(missing.map(photoKey));
  return new Set(list.filter((file) => !gone.has(photoKey(file))).map((file) => file.path));
}

/**
 * The questions left once one is answered. A file chosen for one photo is never offered for another (two photos must
 * never read one original), and a question left with no file ends: that photo stays not found.
 */
export function answerRelink(questions: readonly RelinkQuestion[], answered: RelinkQuestion, file: V3FileLocation | null): RelinkQuestion[] {
  return questions
    .filter((question) => question !== answered)
    .map((question) => (file ? { ...question, candidates: question.candidates.filter((candidate) => candidate.path !== file.path) } : question))
    .filter((question) => question.candidates.length > 0);
}

/**
 * The location a relinked photo takes: the new path, with the time it was added under kept as its identity (so its
 * decisions come back) and the new file's own time kept to recognise it on the next reopen.
 */
export function relinkedLocation(missing: V3FileLocation, file: V3FileLocation): V3FileLocation {
  const disk = file.lastModified !== missing.lastModified ? { diskModified: file.lastModified } : {};
  return { path: file.path, name: missing.name, size: missing.size, lastModified: missing.lastModified, ...disk };
}
