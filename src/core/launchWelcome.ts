// Pure decisions for the launch welcome screen. No DOM, React or providers.

export type LaunchProfile = { signedIn: true; displayName: string | null; initial: string | null };
/** editedAt is an ISO date. */
export type LastProject = {
  id: string; name: string; photoCount: number; editedAt: string;
  /** Up to three references to previews already stored on this device, shown on the "pick up" card (never the pictures). */
  thumbs?: { keys: string[]; developVersion: number };
  /** Photos still to review when the project was last open (preview 'shootMoments'). A whole number, 0 or more; absent when unknown. */
  toReview?: number;
};

/** A stored "still to review" count is used only when it is a whole number, 0 or more; anything else stays unknown. */
export function validToReview(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}
/**
 * Photos still to review on the "pick up" card (preview 'Shoot moments'): a number only when one was remembered and is
 * above 0. With none left, or none known, the card is the same as without the preview.
 */
export function cardToReview(project: Pick<LastProject, 'toReview'>, shootMoments: boolean): number | null {
  const count = validToReview(project.toReview);
  return shootMoments && count !== undefined && count > 0 ? count : null;
}

export type WelcomeState = 'first' | 'signedIn' | 'guest';
export type WelcomeInput = {
  profile: LaunchProfile | null;
  accountInLicence: boolean;
  launchedBefore: boolean;
  hasProjects: boolean;
};

export function chooseWelcome(input: WelcomeInput): WelcomeState {
  if (input.profile || input.accountInLicence) return 'signedIn';
  if (input.launchedBefore || input.hasProjects) return 'guest';
  return 'first';
}

/** Only guests who chose to skip go straight to their work. */
export function shouldSkipWelcome(state: WelcomeState, skipChosen: boolean): boolean {
  return state === 'guest' && skipChosen;
}

/** Apple's "Hide My Email" addresses: the part before @ is random letters, never a name to greet someone by. */
const PRIVATE_RELAY_DOMAIN = 'privaterelay.appleid.com';

export function profileFromSession(session: { email?: string; displayName?: string }): LaunchProfile {
  const name = session.displayName?.trim();
  const [user, domain] = (session.email ?? '').split('@');
  const local = domain?.trim().toLowerCase() === PRIVATE_RELAY_DOMAIN ? undefined : user?.trim();
  const displayName = name || local || null;
  const first = displayName ? Array.from(displayName)[0] : undefined;
  return { signedIn: true, displayName, initial: first ? first.toUpperCase() : null };
}

export type EmailFailure = 'wrong-or-unknown' | 'in-use' | 'weak-password' | 'invalid-email' | 'offline' | 'other';

export function emailNextStep(
  stage: 'signIn' | 'create',
  failure: EmailFailure,
): 'offer-create' | 'say-wrong-password' | 'show-error' {
  if (stage === 'signIn' && failure === 'wrong-or-unknown') return 'offer-create';
  if (stage === 'create' && failure === 'in-use') return 'say-wrong-password';
  return 'show-error';
}
