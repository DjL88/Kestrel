/**
 * Settings › Account › Plan and credits (plans switch only; plans.ts). Says the plan in words, then the credits in three
 * separate lines: this month's (end at the month), last month's still usable first in the grace days, and top-up
 * credits (never expire). Upgrade to Pro and Top up open the Pro sheet (Paddle checkout on the website, priced by the
 * server). Offline or signed out it stays calm: it says what is known and when, and nothing local waits for it.
 */
import { language } from '../../i18n/messages';
import { DEFAULT_CREDIT_RULES } from '../../core/credits';
import type { PlanState } from './plans';
import { T, say, type TextKey } from './text';

const dates = new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long' });
const day = (ms: number) => dates.format(new Date(ms));
const PLAN_WORDS: Record<PlanState['plan'], TextKey> = { basic: 'planBasic', pro: 'planPro', plus: 'planPlus' };

export function PlanSection({ state, onSignIn, onUpgrade, onTopUp }: {
  state: PlanState;
  onSignIn: () => void;
  onUpgrade: () => void;
  onTopUp: () => void;
}) {
  if (!state.on) return null;
  const answer = state.known?.answer ?? null;
  const rules = answer?.rules ?? DEFAULT_CREDIT_RULES;
  const wallet = answer?.wallet ?? null;
  const paid = state.plan !== 'basic';
  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-plan" data-testid="v3-plan-section" data-plan={state.plan}>
      <h3 id="v3-set-plan">{T.planHeading}</h3>
      <p data-testid="v3-plan-name">{say('planNow', { plan: T[PLAN_WORDS[state.plan]] })}</p>
      <p className="v3-muted">{paid ? say('planProWhat', { credits: rules.monthly[state.plan] }) : say('planBasicWhat', { credits: rules.monthly.basic })}</p>
      {wallet ? (
        <ul className="v3-plain-list" data-testid="v3-credits">
          {wallet.needsVerifiedSignIn
            ? <li>{T.planCreditsVerify}</li>
            : <li data-testid="v3-credits-monthly">{say('planCreditsMonthly', { left: wallet.monthlyLeft, included: wallet.monthlyIncluded, date: day(wallet.resetsAtMs) })}</li>}
          {wallet.graceLeft > 0 && wallet.graceEndsAtMs !== null && wallet.graceEndsAtMs > Date.now() && (
            <li data-testid="v3-credits-grace">{say('planCreditsGrace', { left: wallet.graceLeft, date: day(wallet.graceEndsAtMs) })}</li>
          )}
          <li data-testid="v3-credits-topup">{say('planCreditsTopUp', { left: wallet.topUpLeft })}</li>
        </ul>
      ) : (
        <p className="v3-muted" data-testid="v3-credits-unknown">{state.signedIn ? T.planCreditsUnknown : T.planCreditsSignIn}</p>
      )}
      {state.known && (!state.online || !state.fresh) && (
        <p className="v3-muted" role="status" data-testid="v3-credits-offline">{say('planCreditsOffline', { date: day(state.known.checkedAtMs) })}</p>
      )}
      <p className="v3-muted v3-small">{T.planCreditsWhat}</p>
      <div className="v3-row">
        {!state.signedIn && <button type="button" className="v3-shell-button" onClick={onSignIn}>{T.accountSignIn}</button>}
        {!paid && <button type="button" className="v3-shell-button v3-primary" onClick={onUpgrade} data-testid="v3-plan-upgrade">{T.planUpgrade}</button>}
        <button type="button" className="v3-shell-button" onClick={onTopUp} data-testid="v3-plan-topup">{T.planTopUp}</button>
      </div>
    </section>
  );
}
