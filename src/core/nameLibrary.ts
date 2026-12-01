/**
 * Settings › Auto Correct (owner, 1 Dec 2026): the shared list of camera and lens names, and the names in the person's
 * own library. Pure and unit-tested; the download and the device storage are in src/providers/sharedNameList.ts.
 *
 * - The shared list is one Firestore document, `nameLists/shared`, kept by InFlight and readable by anyone (see
 *   firestore.rules). It is only ever downloaded: nothing about the person's cameras, lenses or photos is sent.
 * - Built-in rules (src/core/autoCorrectNames.ts) are the bundled seed, so names are tidy with no download at all.
 * - The person's own changes are kept apart from the list and always win; a later download never replaces them.
 * - The tab lists only names found in the person's own photos (`rememberNames`), kept on this device.
 */
import { friendlyCamera, friendlyLens, type NameKind, type NameRule } from './autoCorrectNames';

export interface SharedName { kind: NameKind; file: string; shown: string }

export interface SharedNameList {
  schema: 1;
  /** Goes up by one with each published list; a device never goes back to a lower one. */
  version: number;
  /** When the list was published (ms since 1970). */
  updatedAt: number;
  names: SharedName[];
}

/** Limits on a downloaded list, so a bad document can never fill the device or the screen. */
export const MAX_SHARED_NAMES = 20_000;
export const MAX_NAME_LENGTH = 120;
/** At most this many names from the person's photos are remembered. */
export const MAX_SEEN_NAMES = 2_000;

// Control characters and the two Unicode line separators (U+2028, U+2029).
const CONTROL = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]');
const norm = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase();
const tidy = (value: string) => value.replace(/\s+/g, ' ').trim();

/** A name that may be kept: a string, not empty, not too long, with no control characters. */
function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = tidy(value);
  return text && text.length <= MAX_NAME_LENGTH && !CONTROL.test(text) ? text : null;
}

function cleanNames(values: unknown): SharedName[] {
  if (!Array.isArray(values)) return [];
  const out: SharedName[] = [];
  const seen = new Set<string>();
  for (const value of values.slice(0, MAX_SHARED_NAMES)) {
    if (!value || typeof value !== 'object') continue;
    const entry = value as Record<string, unknown>;
    const kind = entry.kind === 'camera' || entry.kind === 'lens' ? entry.kind : null;
    const file = cleanName(entry.file), shown = cleanName(entry.shown);
    if (!kind || !file || !shown) continue;
    const key = `${kind}|${norm(file)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, file, shown });
  }
  return out;
}

/** A list as this device keeps it, checked again on every read (a changed copy is dropped, never trusted). */
export function parseNameList(value: unknown): SharedNameList | null {
  if (!value || typeof value !== 'object') return null;
  const list = value as Record<string, unknown>;
  if (list.schema !== 1) return null;
  const version = list.version, updatedAt = list.updatedAt;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return null;
  if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || updatedAt <= 0) return null;
  return { schema: 1, version, updatedAt, names: cleanNames(list.names) };
}

/** Firestore's REST value for one field, as a plain value (only the kinds the list uses). */
function plain(field: unknown): unknown {
  if (!field || typeof field !== 'object') return undefined;
  const f = field as Record<string, unknown>;
  if ('stringValue' in f) return f.stringValue;
  if ('integerValue' in f) { const n = Number(f.integerValue); return Number.isSafeInteger(n) ? n : undefined; }
  if ('timestampValue' in f) { const ms = Date.parse(String(f.timestampValue)); return Number.isFinite(ms) ? ms : undefined; }
  if ('arrayValue' in f) {
    const values = (f.arrayValue as { values?: unknown[] } | null)?.values;
    return Array.isArray(values) ? values.slice(0, MAX_SHARED_NAMES).map(plain) : [];
  }
  if ('mapValue' in f) {
    const fields = (f.mapValue as { fields?: Record<string, unknown> } | null)?.fields ?? {};
    return Object.fromEntries(Object.entries(fields).map(([key, inner]) => [key, plain(inner)]));
  }
  return undefined;
}

/**
 * The shared list from the Firestore document `nameLists/shared`, as its REST API returns it
 * (`{ fields: { schema, version, updatedAt, names: [{ kind, file, shown }] } }`). Null for anything else.
 */
export function parseFirestoreNameList(doc: unknown): SharedNameList | null {
  if (!doc || typeof doc !== 'object') return null;
  const fields = (doc as { fields?: unknown }).fields;
  if (!fields || typeof fields !== 'object') return null;
  const value = plain({ mapValue: { fields } }) as Record<string, unknown>;
  return parseNameList(value);
}

/** Should a downloaded list replace the kept one? Only a newer version does: a device never goes back. */
export function isNewerList(next: SharedNameList, kept: SharedNameList | null): boolean {
  return !kept || next.version > kept.version;
}

// --- The names in the person's own library ---------------------------------------------------------------------------

export interface SeenName { kind: NameKind; file: string }

/** The camera value as the catalogue labels it: make and model, the make left off when the model already names it. */
export function rawCameraLabel(make: string | undefined, model: string | undefined): string {
  const m = tidy(make ?? ''), mo = tidy(model ?? '');
  if (mo && m && mo.toLowerCase().startsWith(m.toLowerCase().split(' ')[0])) return mo;
  return [m, mo].filter(Boolean).join(' ');
}

/** The camera and lens names in these photos' own metadata. */
export function namesInPhotos(photos: readonly { exif: { make?: string; model?: string; lens?: string } }[]): SeenName[] {
  const out: SeenName[] = [];
  for (const photo of photos) {
    const camera = cleanName(rawCameraLabel(photo.exif.make, photo.exif.model));
    if (camera) out.push({ kind: 'camera', file: camera });
    const lens = cleanName(photo.exif.lens);
    if (lens) out.push({ kind: 'lens', file: lens });
  }
  return out;
}

/** The names remembered so far with new ones added (each once, case and spacing ignored), at most MAX_SEEN_NAMES. */
export function rememberNames(kept: readonly SeenName[], found: readonly SeenName[]): SeenName[] {
  const keys = new Set(kept.map((name) => `${name.kind}|${norm(name.file)}`));
  const added: SeenName[] = [];
  for (const name of found) {
    const key = `${name.kind}|${norm(name.file)}`;
    if (keys.has(key)) continue;
    keys.add(key);
    added.push({ kind: name.kind, file: tidy(name.file) });
  }
  if (added.length === 0) return kept as SeenName[];
  // The newest are kept when the limit is reached.
  return [...kept, ...added].slice(-MAX_SEEN_NAMES);
}

/** Remembered names as this device keeps them, checked on read. */
export function parseSeenNames(value: unknown): SeenName[] {
  if (!Array.isArray(value)) return [];
  const out: SeenName[] = [];
  for (const item of value.slice(-MAX_SEEN_NAMES)) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const file = cleanName(entry.file);
    if ((entry.kind === 'camera' || entry.kind === 'lens') && file) out.push({ kind: entry.kind, file });
  }
  return rememberNames([], out);
}

// --- The rows of the Auto Correct tab --------------------------------------------------------------------------------

export interface NameRow {
  kind: NameKind;
  /** As the file writes it. */
  file: string;
  /** As InFlight shows it, with every rule in use. */
  shown: string;
  /** The person changed this one (their own rule): ↺ puts the shared or built-in name back. */
  mine: boolean;
  /** The id of the person's own rule, when there is one. */
  ruleId: string | null;
}

export interface RowFilter { kind: NameKind; onlyMine?: boolean; search?: string }

/** The person's own rule for a name, when there is one. */
export function ownRuleFor(rules: readonly NameRule[], kind: NameKind, file: string): NameRule | null {
  const key = norm(file);
  return rules.find((rule) => rule.source === 'yours' && rule.kind === kind && rule.scope === 'whole' && norm(rule.replace) === key) ?? null;
}

/**
 * The tab's rows: the names found in the person's photos, plus any name they added themselves, of one kind, with what
 * each is shown as. "Only my changes" keeps the ones they changed; search matches either side, ignoring case.
 */
export function nameRows(seen: readonly SeenName[], rules: readonly NameRule[], filter: RowFilter): NameRow[] {
  const files = new Map<string, string>();
  for (const name of seen) if (name.kind === filter.kind && !files.has(norm(name.file))) files.set(norm(name.file), name.file);
  for (const rule of rules) {
    if (rule.source === 'yours' && rule.kind === filter.kind && rule.scope === 'whole' && !files.has(norm(rule.replace))) files.set(norm(rule.replace), rule.replace);
  }
  const query = norm(filter.search ?? '');
  const rows: NameRow[] = [];
  for (const file of files.values()) {
    const own = ownRuleFor(rules, filter.kind, file);
    const mine = Boolean(own && own.on);
    if (filter.onlyMine && !mine) continue;
    const shown = filter.kind === 'camera' ? friendlyCamera(file, rules) : friendlyLens(file, rules);
    if (query && !norm(file).includes(query) && !norm(shown).includes(query)) continue;
    rows.push({ kind: filter.kind, file, shown, mine, ruleId: own?.id ?? null });
  }
  return rows.sort((a, b) => a.shown.localeCompare(b.shown) || a.file.localeCompare(b.file));
}

/** How many names the person changed (for "Only my changes (3)"). */
export function myChangeCount(rules: readonly NameRule[]): number {
  return rules.filter((rule) => rule.source === 'yours' && rule.on).length;
}
