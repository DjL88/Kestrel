import { plural } from '../../../core/locale';

/**
 * Moments in a shoot (preview 'shootMoments', off by default): the quiet card shown when every photo in a project has
 * the person's own decision. British English, the source for every translation. The Finish best button keeps its own
 * words in the v2 area (finishBest).
 */
export const source = {
  region: `Cull finished`,
  title: `Every photo has a decision.`,
  counts: (decided: number, flagged: number, setAside: number) => plural(decided, {
    one: `${decided} photo: ${flagged} flagged, ${setAside} set aside`,
    other: `${decided} photos: ${flagged} flagged, ${setAside} set aside`,
  }),
  showFlagged: `Show my flagged photos`,
  showFlaggedHint: `Clears the other filters, then shows only your flagged photos: best first where InFlight has ranked them, otherwise highest rated first.`,
  close: `Close this note`,
};
