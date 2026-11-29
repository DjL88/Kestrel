import { plural } from '../../../core/locale';

/**
 * Where a shoot has got to (preview 'Shoot moments'): what is left to do on the project list and on the launch welcome's
 * "pick up" card. Plain counts only; exports are not counted, as only a requested download is recorded. British English,
 * the source for every translation.
 */
export const source = {
  /** Project list: photos with no decision yet. */
  toReview: (n: number) => `${n} to review`,
  /** Project list: every photo has a decision (flagged or set aside). */
  allDecided: `All decided`,
  /** Project list: photos with adjustments, masks or a crop. */
  edited: (n: number) => `${n} edited`,
  /** Launch welcome card: photos with no decision when the project was last open. */
  stillToReview: (n: number) => plural(n, { one: `${n} photo still to review`, other: `${n} photos still to review` }),
  /** Launch welcome card: what pressing it does when photos are still to review. */
  opensOnNext: `Opens on the next photo to review`,
};
