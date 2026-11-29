import type { ScheduledContext } from '../../core/engineScheduler';
import type { PhotoFrame } from '../../core/types';
import { guardResult } from '../../core/visionGuardian';
import { askOnDeviceGuardian } from '../../providers/visionGuardian';
import { hasLocalVision } from '../../providers/localVision';
import { v2Text } from '../../i18n/areas/v2';
import { engineText } from '../../i18n/areas/engine';
import { autoUnavailableSentence, isAutoUnavailable, type AutoUnavailable } from './autoUnavailable';
import { autopilotHeldForReview } from './commitAutoEdit';
import type { AutoRun } from './runAuto';

/** `deferred`: not checked or not written only because the person has the photo on screen; the live queue tries again later. */
export type AutoEditOutcome = 'edited' | 'left' | 'held' | 'deferred';

export interface AutoEditPhotoDeps {
  /** The photo as it is now in the open project, or undefined once it is gone. */
  live(): PhotoFrame | undefined;
  /** Still Auto-pilot, and the photo still one Auto-pilot may edit (not rejected, edited, hidden, removed...). */
  untouched(frame: PhotoFrame | undefined): frame is PhotoFrame;
  /** The person has this photo on screen now (the live queue only): it is theirs to look at, so it waits. */
  onScreen?(frameId: string): boolean;
  analyse(frame: PhotoFrame, signal: AbortSignal): Promise<AutoRun | AutoUnavailable | null>;
  /** Write the edit; called inside the scheduler's commit, after `untouched` (and `onScreen`) held on the live photo. True when written. */
  write(frame: PhotoFrame, run: AutoRun, summary: string, at: number): boolean;
  /** Say why the photo was left as it is (Auto-pilot's line for that photo, no notice). */
  sayUnchanged(frameId: string, text: string): void;
}

/**
 * One photo of a background Auto-pilot run: the background batch after an import and the live queue during one both use
 * this, so the guards stay in one place. The live photo is re-checked before the analysis and again when the edit is
 * written; the on-device second opinion, when there is one, can hold the edit back for the person's review.
 */
export async function autoEditPhoto(ctx: ScheduledContext, deps: AutoEditPhotoDeps): Promise<AutoEditOutcome> {
  const flight = v2Text.flight;
  ctx.stage(flight.batchStage);
  const frame = deps.live();
  if (!deps.untouched(frame)) return 'left';
  const onScreen = () => deps.onScreen?.(frame.id) === true;
  if (onScreen()) return 'deferred';
  const run = await deps.analyse(frame, ctx.signal);
  ctx.checkCancelled();
  if (!run) return 'left';
  // Said in the task as this photo's failure, with the reason, so Retry is offered; never a silent skip.
  if (isAutoUnavailable(run)) throw new Error(autoUnavailableSentence(run.unavailable, frame.filename));
  const candidate = run.improved ? run.candidates.find((entry) => entry.edit === run.plan.proposal) : undefined;
  if (!candidate) {
    ctx.commitIfCurrent(() => deps.sayUnchanged(frame.id, run.plan.verdict.kind === 'looks-good' ? flight.leftAlone : run.headline));
    return 'left';
  }
  if (hasLocalVision()) {
    ctx.stage(engineText.workspace.secondOpinionStage);
    const opinion = await askOnDeviceGuardian(candidate.after, 'editNatural');
    ctx.checkCancelled();
    if (guardResult('apply', opinion ? [opinion] : []).status !== 'apply') {
      ctx.commitIfCurrent(() => deps.sayUnchanged(frame.id, autopilotHeldForReview()));
      return 'held';
    }
  }
  // The person may have edited, removed or moved on from it while it was checked: then it is left alone.
  if (!deps.untouched(deps.live())) return 'left';
  if (onScreen()) return 'deferred';
  const at = Date.now();
  let outcome: AutoEditOutcome = 'left';
  ctx.commitIfCurrent(() => {
    if (!deps.untouched(deps.live())) return;
    if (onScreen()) { outcome = 'deferred'; return; }
    if (deps.write(frame, run, candidate.summary || run.headline, at)) outcome = 'edited';
  });
  return outcome;
}
