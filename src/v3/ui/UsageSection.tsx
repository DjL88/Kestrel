/**
 * Settings › Account › Cloud runs (owner, 1 Dec 2026): two bars, "Pro this month" (or "Free this month", 50 runs once signed
 * up) and "Top-up wallet", with the numbers in
 * words beside each (never colour alone) and the order runs are used in, in small type under them. Signed out or on
 * Free: no bars, one line. Shown only behind the same off-by-default switch as Pro (App.tsx `proOn`).
 *
 * Until the control plane's GET /v1/me/runs is wired (the Cloud Run session), the numbers come from a stand-in
 * kept on this device for trying the screen (`inflight.v3.usageStub`); with neither, the section says nothing it does
 * not know.
 */
import { useEffect, useState } from 'react';
import { language } from '../../i18n/messages';
import { monthBar, sanitiseUsage, walletShare, type AccountUsage } from './usage';
import { T, num, say } from './text';

export const USAGE_STUB_KEY = 'inflight.v3.usageStub';

function readStub(): AccountUsage | null {
  try { const raw = localStorage.getItem(USAGE_STUB_KEY); return raw ? sanitiseUsage(JSON.parse(raw)) : null; } catch { return null; }
}

const shortDay = (iso: string) => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
const monthName = (yyyyMm: string) => new Intl.DateTimeFormat(language, { month: 'long', timeZone: 'UTC' }).format(new Date(`${yyyyMm}-01T00:00:00Z`));
const money = (amount: number, currency: string) => new Intl.NumberFormat(language, { style: 'currency', currency, maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);

export function UsageSection({ signedIn, onTopUp, usage: given }: { signedIn: boolean; onTopUp: () => void; usage?: AccountUsage | null }) {
  const [usage, setUsage] = useState<AccountUsage | null>(() => given ?? null);
  useEffect(() => { if (given === undefined) setUsage(readStub()); }, [given]);

  // Signed out, nothing known, or a plan with no cloud runs at all: one calm line, no bars.
  if (!signedIn || !usage || (usage.plan === 'free' && usage.month.included === 0)) {
    return (
      <section className="v3-settings-section" aria-labelledby="v3-set-usage" data-testid="v3-usage">
        <h3 id="v3-set-usage">{T.usageHeading}</h3>
        <p className="v3-muted" data-testid="v3-usage-free">{T.usageFree}</p>
      </section>
    );
  }

  const bar = monthBar(usage);
  const resets = shortDay(usage.month.resetsOn);
  const usedWords = say('usageMonthUsed', { used: num(Math.min(usage.month.used, usage.month.included + (usage.rollover?.runs ?? 0))), included: num(usage.month.included), date: resets });
  const rolloverWords = usage.rollover
    ? say('usageRollover', { runs: num(usage.rollover.runs), month: monthName(usage.rollover.fromMonth), date: shortDay(usage.rollover.expiresOn) })
    : null;
  const walletWords = say('usageWalletLeft', { runs: num(usage.wallet.runs) });
  // Free (50 runs a month once signed up, owner 1 Dec): its own month bar; the wallet only once it holds runs.
  const free = usage.plan === 'free';
  const showWallet = !free || usage.wallet.runs > 0;

  return (
    <section className="v3-settings-section v3-usage" aria-labelledby="v3-set-usage" data-testid="v3-usage">
      <h3 id="v3-set-usage">{T.usageHeading}</h3>

      <div className="v3-usage-row" data-testid="v3-usage-month">
        <div className="v3-usage-head"><strong>{free ? T.usageFreeTitle : T.usageMonthTitle}</strong><span>{usedWords}</span></div>
        <div className="v3-usage-bar" role="img" aria-label={rolloverWords ? `${usedWords}. ${rolloverWords}` : usedWords}>
          <span className="v3-usage-fill" style={{ width: `${Math.round(bar.usedShare * 1000) / 10}%` }} />
          {bar.rolloverShare > 0 && <span className="v3-usage-rollover" style={{ width: `${Math.round(bar.rolloverShare * 1000) / 10}%` }} />}
        </div>
        {rolloverWords && <p className="v3-usage-note" data-testid="v3-usage-rollover"><span className="v3-usage-key is-rollover" aria-hidden="true" />{rolloverWords}</p>}
        {bar.paused && <p className="v3-usage-paused" role="status" data-testid="v3-usage-paused">{say('usagePaused', { date: resets })}</p>}
      </div>

      {showWallet && (
      <div className="v3-usage-row" data-testid="v3-usage-wallet">
        <div className="v3-usage-head"><strong>{T.usageWalletTitle}</strong><span>{walletWords}</span></div>
        <div className="v3-usage-bar" role="img" aria-label={walletWords}>
          <span className="v3-usage-fill is-wallet" style={{ width: `${Math.round(walletShare(usage) * 1000) / 10}%` }} />
        </div>
        {usage.topUp && (
          <button type="button" className="v3-shell-button v3-usage-topup" onClick={onTopUp} data-testid="v3-usage-topup">
            {T.usageTopUp} · {say('usageTopUpOffer', { price: money(usage.topUp.price.amount, usage.topUp.price.currency), runs: num(usage.topUp.runs) })}
          </button>
        )}
      </div>
      )}

      {showWallet && <p className="v3-usage-order">{T.usageOrder}</p>}
    </section>
  );
}
