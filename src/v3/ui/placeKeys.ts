/**
 * The four places (Add → Choose → Edit → Share) as pure rules, tested without a browser: which are open, why one is
 * not, where Back goes, and which command opens which place. The keys themselves are in `input/commands.ts`.
 * A place that has nothing to show yet is disabled with its reason in words ("Add photos first"), never hidden.
 */
import type { V3CommandId } from './input/commands';

export type Place = 'add' | 'choose' | 'edit' | 'share';
export const PLACES: readonly Place[] = ['add', 'choose', 'edit', 'share'];

export interface PlaceContent {
  photos: number;
  picks: number;
}

export function placeEnabled(place: Place, content: PlaceContent): boolean {
  return disabledReason(place, content) === null;
}

/** The words (a `v3` key) that say why a place is not open yet, or null when it is open. */
export function disabledReason(place: Place, { photos, picks }: PlaceContent): 'needPhotos' | 'needPicks' | null {
  if (place === 'add') return null;
  if (photos <= 0) return 'needPhotos';
  if (place === 'choose') return null;
  return picks > 0 ? null : 'needPicks';
}

/** Back on a phone goes to the place before this one; Add has no Back. A place may handle Back itself first. */
export function backPlace(place: Place): Place | null {
  const at = PLACES.indexOf(place);
  return at > 0 ? PLACES[at - 1] : null;
}

const PLACE_COMMANDS: Partial<Record<V3CommandId, Place>> = {
  'place.add': 'add', 'place.choose': 'choose', 'place.edit': 'edit', 'place.share': 'share',
};

export function placeForCommand(id: V3CommandId): Place | null {
  return PLACE_COMMANDS[id] ?? null;
}

/** A place stays where it is while it still has content; otherwise the nearest open place before it. */
export function settlePlace(place: Place, content: PlaceContent): Place {
  let at = PLACES.indexOf(place);
  while (at > 0 && !placeEnabled(PLACES[at], content)) at -= 1;
  return PLACES[Math.max(0, at)];
}
