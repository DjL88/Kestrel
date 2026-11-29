/**
 * The end of a cull (preview 'shootMoments', off by default): when the last photo still to review gets the person's own
 * decision, a quiet card says every photo now has one and offers next steps. This file holds the rule for when that
 * card shows, kept pure so it can be tested without the editor.
 *
 * The card is a transition, not a state. It never shows because a project is opened already fully decided, because
 * photos were imported or removed, or because Auto cull (or anything else that was not the person) made the last
 * decision. It shows at most once per project in a session: after that, reworking a decision (an undo, a photo put back
 * and decided again) neither brings it back nor announces it again. It never decides anything itself.
 */

export type CullDecision = 'unreviewed' | 'keep' | 'reject';

export interface DecidedPhoto {
  id: string;
  decision: CullDecision;
}

export interface CullDoneCounts {
  /** Every photo in the project (removed photos are not passed in). */
  decided: number;
  flagged: number;
  setAside: number;
}

/** The ids still to review: photos with no decision yet. */
export function toReviewIds(photos: readonly DecidedPhoto[]): Set<string> {
  return new Set(photos.filter((photo) => photo.decision === 'unreviewed').map((photo) => photo.id));
}

/** What the card says: how many photos have a decision, and how many of them are flagged or set aside. */
export function cullDoneCounts(photos: readonly DecidedPhoto[]): CullDoneCounts {
  let flagged = 0;
  let setAside = 0;
  for (const photo of photos) {
    if (photo.decision === 'keep') flagged += 1;
    else if (photo.decision === 'reject') setAside += 1;
  }
  return { decided: flagged + setAside, flagged, setAside };
}

export interface CullDoneInput {
  /** The project's photos before this change, or null when this is the first look at the project in this session. */
  before: readonly DecidedPhoto[] | null;
  after: readonly DecidedPhoto[];
  /** The photos the person decided on themselves since the last change to what is left to review. */
  decidedByPerson: ReadonlySet<string>;
  /** The person closed the card for this project earlier in this session. */
  dismissed: boolean;
  /** The card has already shown for this project in this session (it shows at most once). */
  alreadyShown?: boolean;
}

/**
 * True when this change is the moment the cull finished: some photos were still to review before, none are now, and at
 * least one of the photos that just got a decision was decided by the person.
 */
export function cullJustFinished({ before, after, decidedByPerson, dismissed, alreadyShown = false }: CullDoneInput): boolean {
  if (dismissed || alreadyShown || before === null || after.length === 0) return false;
  const wasLeft = toReviewIds(before);
  if (wasLeft.size === 0) return false;
  if (after.some((photo) => photo.decision === 'unreviewed')) return false;
  return after.some((photo) => photo.decision !== 'unreviewed' && wasLeft.has(photo.id) && decidedByPerson.has(photo.id));
}

/**
 * Whether the card shows after this change. It hides as soon as any photo is to review again (an undo, a photo put
 * back, an import), and otherwise stays as it was unless the cull has just finished. Once it has shown for a project,
 * it does not come back in that session.
 */
export function cullDoneVisible(shown: boolean, input: CullDoneInput): boolean {
  if (input.dismissed) return false;
  if (input.after.length === 0 || input.after.some((photo) => photo.decision === 'unreviewed')) return false;
  return shown || cullJustFinished(input);
}

/** Did this change alter what is left to review? The record of the person's own decisions starts again when it does. */
export function toReviewChanged(before: readonly DecidedPhoto[] | null, after: readonly DecidedPhoto[]): boolean {
  if (before === null) return true;
  const was = toReviewIds(before);
  const now = toReviewIds(after);
  if (was.size !== now.size) return true;
  for (const id of now) if (!was.has(id)) return true;
  return false;
}
