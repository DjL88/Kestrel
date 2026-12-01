/**
 * Ctrl/Cmd+K: search every command (input/commands.ts `V3_COMMANDS`) by its name or its key, as pure rules. No DOM;
 * unit-tested in commandRanking.test.ts. The search screen is CommandSearch.tsx.
 *
 * - Names are matched without case or accents ("reglages" finds "Réglages"), each word of the query on its own, so
 *   "zoom in" and "in zoom" both find "Zoom in".
 * - A name that starts with the query comes first, then a word that does, then a match anywhere; a key typed on its
 *   own ("p", "ctrl+z") finds the command it belongs to. Ties keep the list's own order (places, photo, panels).
 * - Only commands that can run here are listed: shell commands always, a place's command when the place on screen has
 *   it or understands its usual key. Steps for "the slider in use" and the search itself are never listed.
 */
import type { V3Command, V3CommandId } from './input/commands';

export interface SearchEntry {
  id: V3CommandId;
  /** The command's name in the session's language. */
  name: string;
  /** Its keys as shown ("Ctrl+Z", "P"); empty when it has none. */
  keys: readonly string[];
}

export interface SearchHit extends SearchEntry {
  score: number;
}

/** Commands never offered by the search: it cannot run them usefully from a list. */
const NOT_LISTED: ReadonlySet<V3CommandId> = new Set<V3CommandId>([
  'app.search', 'view.picks', 'slider.up', 'slider.down', 'slider.upMore', 'slider.downMore', 'slider.reset',
]);

/** Lower case without accents or extra spaces, for matching. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Whether the search lists this command now. */
export function listable(command: Pick<V3Command, 'id' | 'owner' | 'fallback'>, registered: ReadonlySet<V3CommandId>): boolean {
  if (NOT_LISTED.has(command.id)) return false;
  return command.owner === 'shell' || registered.has(command.id) || Boolean(command.fallback);
}

/** How well one entry matches the folded query (0: not at all). */
function scoreOf(entry: SearchEntry, query: string): number {
  const name = fold(entry.name);
  const keys = entry.keys.map(fold);
  if (keys.includes(query)) return 5;
  if (name === query) return 4;
  if (name.startsWith(query)) return 3;
  const words = query.split(' ');
  const nameWords = name.split(/[\s,:·/()-]+/).filter(Boolean);
  // Every word of the query must be found; a word that starts a word of the name counts more than one inside.
  let total = 0;
  for (const word of words) {
    if (nameWords.some((part) => part.startsWith(word))) total += 2;
    else if (name.includes(word)) total += 1;
    else if (keys.some((key) => key === word)) total += 1;
    else return 0;
  }
  return total / words.length;
}

/** The entries that match, best first; every entry (in order) for an empty query. */
export function searchCommands(entries: readonly SearchEntry[], query: string, limit = 40): SearchHit[] {
  const q = fold(query);
  if (!q) return entries.slice(0, limit).map((entry) => ({ ...entry, score: 0 }));
  return entries
    .map((entry, order) => ({ entry, order, score: scoreOf(entry, q) }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map(({ entry, score }) => ({ ...entry, score }));
}

/** The next highlighted row for an arrow, Home or End key (wrapping at the ends), or null for other keys. */
export function moveHighlight(key: string, at: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowDown': return (at + 1) % count;
    case 'ArrowUp': return (at - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    case 'PageDown': return Math.min(count - 1, at + 8);
    case 'PageUp': return Math.max(0, at - 8);
    default: return null;
  }
}
