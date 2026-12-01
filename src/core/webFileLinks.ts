/**
 * Where a photo is when it was chosen in a browser that can keep file handles (Chrome and Edge on a computer), as pure
 * rules. A page is never given a file's path, so the place is the handle the person chose (a folder, or one photo) kept
 * in this browser, and the photo's way from it: `webfs:<root id>/<folder name>/<sub folders>/<file name>`. The same link
 * is stored in a project's list of locations as a desktop path is, so reopening and Find moved photos use one set of
 * rules (`v3/engine/locations.ts`). Nothing here reads or writes a file.
 */

export const WEB_LINK_PREFIX = 'webfs:';

/** A root id: letters, digits and dashes only, so it can never contain the separator. */
const ROOT_ID = /^[A-Za-z0-9-]{1,64}$/;

export interface WebLink {
  /** The kept handle this photo is reached from. */
  rootId: string;
  /**
   * The names from the root to the photo. For a folder root the first is the folder's own name (shown to the person,
   * skipped when walking); for a single chosen photo it is just the photo's name.
   */
  parts: string[];
}

const cleanPart = (part: string) => part.length > 0 && part !== '.' && part !== '..' && !/[\\/]/.test(part);

/** The link for a photo under a kept handle; null when the root id or a name could not be a real one. */
export function webLink(rootId: string, parts: readonly string[]): string | null {
  if (!ROOT_ID.test(rootId) || parts.length === 0 || !parts.every(cleanPart)) return null;
  return `${WEB_LINK_PREFIX}${rootId}/${parts.map(encodeURIComponent).join('/')}`;
}

/** A stored link read back, or null when it is not a well-formed browser link (a desktop path, a cloud link, junk). */
export function parseWebLink(link: string): WebLink | null {
  if (typeof link !== 'string' || !link.startsWith(WEB_LINK_PREFIX)) return null;
  const [rootId, ...encoded] = link.slice(WEB_LINK_PREFIX.length).split('/');
  if (!rootId || !ROOT_ID.test(rootId) || encoded.length === 0) return null;
  try {
    const parts = encoded.map(decodeURIComponent);
    return parts.every(cleanPart) ? { rootId, parts } : null;
  } catch {
    return null;
  }
}

export const isWebLink = (link: string) => parseWebLink(link) !== null;

/** What the person sees for a link: the folder and file names, never the internal id. Anything else is shown as it is. */
export function shownPath(link: string): string {
  const parsed = parseWebLink(link);
  return parsed ? parsed.parts.join('/') : link;
}

/** The kept roots a list of links needs, each once, in first-seen order. */
export function rootsOf(links: readonly string[]): string[] {
  const out: string[] = [];
  for (const link of links) {
    const parsed = parseWebLink(link);
    if (parsed && !out.includes(parsed.rootId)) out.push(parsed.rootId);
  }
  return out;
}

/** A fresh root id (random, so two choices never share one). */
export function newRootId(random: () => number = Math.random): string {
  const bytes = Array.from({ length: 16 }, () => Math.floor(random() * 256));
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}
