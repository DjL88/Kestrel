/**
 * Keywords and manual collections (Lightroom Classic parity, no generation): pure rules shared by the V3 engine and UI.
 *
 * A keyword is a path written with ">" ("Birds > Kingfisher"); it is stored as its tidy text, so "birds>kingfisher" and
 * "Birds > Kingfisher" are the same keyword (case-insensitive, first spelling kept). A collection is a plain name. Both are
 * catalogue metadata only: they never touch an original. On a sidecar the keyword is written as its leaf and each parent
 * (dc:subject), as Lightroom does with "Include on export" parents.
 */

export const MAX_KEYWORDS = 64;
export const MAX_COLLECTIONS = 32;
const MAX_LENGTH = 200;

const tidyPart = (part: string) => part.normalize('NFC').replace(/\s+/g, ' ').trim();

/** One keyword tidied ("birds>  kingfisher" → "birds > kingfisher"), or null when nothing is left. */
export function cleanKeyword(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const parts = text.split('>').map(tidyPart).filter(Boolean);
  if (!parts.length) return null;
  const out = parts.join(' > ');
  return out.length > MAX_LENGTH ? null : out;
}

/** A collection name tidied, or null. */
export function cleanCollection(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const out = tidyPart(text);
  return out && out.length <= MAX_LENGTH ? out : null;
}

const key = (text: string) => text.toLocaleLowerCase('en-GB');

/** Several keywords typed at once, split on commas, semicolons or new lines. */
export function parseKeywords(typed: string): string[] {
  return uniqueList(typed.split(/[,;\n]/g).map(cleanKeyword), MAX_KEYWORDS);
}

function uniqueList(items: readonly (string | null)[], max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (!item || seen.has(key(item))) continue;
    seen.add(key(item));
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

/** A stored list read back safely (unknown input gives an empty list). */
export function sanitiseKeywords(value: unknown): string[] {
  return Array.isArray(value) ? uniqueList(value.map(cleanKeyword), MAX_KEYWORDS) : [];
}
export function sanitiseCollections(value: unknown): string[] {
  return Array.isArray(value) ? uniqueList(value.map(cleanCollection), MAX_COLLECTIONS) : [];
}

/** Add keywords to a list (already there: unchanged). */
export function addKeywords(list: readonly string[], add: readonly string[]): string[] {
  return uniqueList([...list, ...add.map(cleanKeyword)], MAX_KEYWORDS);
}
/** Take keywords off a list (case-insensitive). */
export function removeKeywords(list: readonly string[], remove: readonly string[]): string[] {
  const gone = new Set(remove.map(cleanKeyword).filter((k): k is string => Boolean(k)).map(key));
  return list.filter((item) => !gone.has(key(item)));
}
export function addCollection(list: readonly string[], name: string): string[] {
  return uniqueList([...list, cleanCollection(name)], MAX_COLLECTIONS);
}
export function removeCollection(list: readonly string[], name: string): string[] {
  const gone = cleanCollection(name);
  return gone ? list.filter((item) => key(item) !== key(gone)) : [...list];
}

/** True when a photo's keywords hold this one or a child of it ("Birds" finds "Birds > Kingfisher"). */
export function hasKeyword(list: readonly string[] | undefined, wanted: string): boolean {
  const target = cleanKeyword(wanted);
  if (!target || !list) return false;
  const k = key(target);
  return list.some((item) => key(item) === k || key(item).startsWith(`${k} > `));
}

/** The flat words for a sidecar's dc:subject: each keyword's leaf and its parents, once each. */
export function keywordsForXmp(list: readonly string[] | undefined): string[] {
  const parts: (string | null)[] = [];
  for (const item of list ?? []) {
    const path = item.split(' > ');
    for (let i = path.length - 1; i >= 0; i -= 1) parts.push(path[i]);
  }
  return uniqueList(parts, MAX_KEYWORDS);
}

/** Every collection name used, sorted, with how many photos are in each. */
export function collectionCounts(photos: readonly { collections?: readonly string[] }[]): { name: string; count: number }[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const photo of photos) {
    for (const name of photo.collections ?? []) {
      const entry = counts.get(key(name)) ?? { name, count: 0 };
      entry.count += 1;
      counts.set(key(name), entry);
    }
  }
  return [...counts.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
}

/**
 * A search query's keyword and collection parts: `keyword:Birds` (or `kw:`) and `collection:"Trip 2026"` (or `in:`).
 * What is left is ordinary words. Quotes keep spaces together.
 */
export function splitTagQuery(query: string): { keywords: string[]; collections: string[]; rest: string } {
  const keywords: string[] = [];
  const collections: string[] = [];
  const rest = query.replace(/\b(keyword|kw|collection|in):(?:"([^"]*)"|(\S+))/gi, (_all, kind: string, quoted?: string, bare?: string) => {
    const value = (quoted ?? bare ?? '').trim();
    if (value) (/^(keyword|kw)$/i.test(kind) ? keywords : collections).push(value);
    return ' ';
  });
  return { keywords, collections, rest: rest.replace(/\s+/g, ' ').trim() };
}

/** True when a photo is in every collection and has every keyword the query names. */
export function matchesTagQuery(
  photo: { keywords?: readonly string[]; collections?: readonly string[] },
  parts: { keywords: readonly string[]; collections: readonly string[] },
): boolean {
  const mine = new Set((photo.collections ?? []).map(key));
  return parts.keywords.every((k) => hasKeyword(photo.keywords, k))
    && parts.collections.every((c) => { const name = cleanCollection(c); return Boolean(name && mine.has(key(name))); });
}

/** Every top-level keyword (the first part of its path, so "Birds > Kingfisher" counts under "Birds"), sorted, with photo counts. */
export function keywordCounts(photos: readonly { keywords?: readonly string[] }[]): { name: string; count: number }[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const photo of photos) {
    const seen = new Set<string>();
    for (const item of photo.keywords ?? []) {
      const top = item.split(' > ')[0];
      if (seen.has(key(top))) continue;
      seen.add(key(top));
      const entry = counts.get(key(top)) ?? { name: top, count: 0 };
      entry.count += 1;
      counts.set(key(top), entry);
    }
  }
  return [...counts.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
}

/** A filter value from the Choose tag select: "k:Birds" (keyword, children included) or "c:Trip" (collection). */
export function matchesTagFilter(photo: { keywords?: readonly string[]; collections?: readonly string[] }, value: string): boolean {
  if (!value) return true;
  const name = value.slice(2);
  if (value.startsWith('k:')) return matchesTagQuery(photo, { keywords: [name], collections: [] });
  if (value.startsWith('c:')) return matchesTagQuery(photo, { keywords: [], collections: [name] });
  return true;
}
