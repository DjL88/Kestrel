/**
 * The Styles Library on the device side (owner, 1 Dec 2026): what is sent when a person shares a style, and how the
 * reviewed list that comes back is read and kept for offline use. Pure: the network and storage are the caller's
 * (src/v3/ui/styleLibraryClient.ts). The server side is services/control-plane/src/styleLibrary.ts.
 *
 * Sent, only after the person agreed in words on the Share step: the style's name (shown to others), up to four genre
 * words, and its slider numbers (global changes, an optional gentle curve, optional subject/background/sky steps).
 * Never a photo, file name, EXIF, camera, place, project or account name. The account is known to the server only as a
 * pseudonym, so the person can withdraw what they shared; other people never see who shared a style.
 *
 * Received: only styles an administrator approved. Every value is checked and clamped again here (styles.readStyle),
 * so a Library entry can never push a slider past what a style made on this device could.
 */
import { cleanAreaSteps } from './styleAreas';
import { cleanCurve, cleanDelta, cleanStyleName, readStyle, type Style } from './styles';

export const LIBRARY_ID_PREFIX = 'library:';
const LIBRARY_ID = /^[a-f0-9]{24}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const LIBRARY_MAX = 200;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Exactly what goes to the server when a style is shared: nothing else is added. Null when there is nothing to share. */
export function shareRequest(style: Style): { consent: true; style: Record<string, unknown> } | null {
  const name = cleanStyleName(style.name);
  const delta = cleanDelta(style.delta);
  const curve = cleanCurve(style.curve);
  const areas = cleanAreaSteps(style.areas);
  if (!name || (!Object.keys(delta).length && !curve && !areas.length)) return null;
  return {
    consent: true,
    style: { name, genres: style.genres.slice(0, 4), delta, ...(curve ? { curve } : {}), ...(areas.length ? { areas } : {}) },
  };
}

export interface LibraryList {
  /** False when the server has no Library (not set up): the panel says so rather than showing an error. */
  available: boolean;
  /** The day the list was made (the server's), shown with a cached list. */
  day: string | null;
  styles: Style[];
}

/** The server's list (GET /v1/styles/library) or a cached copy of it. Anything unusable is left out; null if unreadable. */
export function parseLibraryList(value: unknown): LibraryList | null {
  let data = value;
  if (typeof value === 'string') { try { data = JSON.parse(value); } catch { return null; } }
  if (!isObj(data) || typeof data.available !== 'boolean') return null;
  const day = typeof data.day === 'string' && DAY.test(data.day) ? data.day : null;
  const styles: Style[] = [];
  for (const item of Array.isArray(data.styles) ? data.styles.slice(0, LIBRARY_MAX) : []) {
    if (!isObj(item) || typeof item.id !== 'string') continue;
    const bare = item.id.startsWith(LIBRARY_ID_PREFIX) ? item.id.slice(LIBRARY_ID_PREFIX.length) : item.id;
    if (!LIBRARY_ID.test(bare)) continue;
    const style = readStyle({ ...item, id: `${LIBRARY_ID_PREFIX}${bare}` }, 'library');
    if (style && !styles.some((s) => s.id === style.id)) styles.push(style);
  }
  return { available: data.available, day, styles };
}

/** The list as kept on the device for offline use (the same shape the server sends, already cleaned). */
export const serialiseLibraryList = (list: LibraryList) => JSON.stringify({
  available: list.available, day: list.day,
  styles: list.styles.map(({ id, name, genres, delta, curve, areas }) => ({ id, name, genres, delta, ...(curve ? { curve } : {}), ...(areas?.length ? { areas } : {}) })),
});
