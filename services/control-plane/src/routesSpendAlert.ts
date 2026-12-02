/**
 * The owner's spend alert by email (1 Dec 2026; the rule is spendAlert.ts). Cloud Scheduler calls this once a day with a
 * Google-signed OIDC token for its own service account; nothing else may call it. When this month's cloud cost (the cost
 * model plus the processing service's measured seconds) has reached the HIGHER of 80% of net takings or £20, the owner
 * gets one email for that month and level. An alert only: nothing is switched off, ever.
 */
import type { Route } from './http.ts';
import { ApiError } from './http.ts';
import type { AppContext } from './appContext.ts';
import { verifyGoogleIdToken } from './googleIdToken.ts';
import { netTakingsOf, spendAlertFor, type SpendAlert } from './spendAlert.ts';
import { pencePerServiceMs } from '../../../src/core/runTicket.ts';

/** Cloud Run europe-west2, 2 vCPU / 8 GiB, request-based (Cloud Billing catalogue, 1 Dec 2026). */
export const DEFAULT_POUNDS_PER_INSTANCE_SECOND = 0.0000726;
const pounds = (pence: number) => '£' + (pence / 100).toFixed(2);

/** This month's alert from the cost model and the month's recorded sales; null when either is not known. */
export async function monthSpendAlert(ctx: Pick<AppContext, 'options'>, month: string, nowMs: number): Promise<(SpendAlert & { month: string }) | null> {
  const { options } = ctx;
  const p = options.payments;
  const sp = options.spend;
  const [spentPence, sales, processingMs] = await Promise.all([
    sp ? sp.guard.spent(nowMs).catch(() => null) : Promise.resolve(null),
    !p ? Promise.resolve(null) : (p.listTransactionsForMonth
      ? p.listTransactionsForMonth(month)
      : p.listTransactions(1000).then((all) => all.filter((x) => x.supplyDate.startsWith(month)))).catch(() => null),
    options.runs ? options.runs.meter.serviceMs(month).catch(() => null) : Promise.resolve(null),
  ]);
  const processingPence = processingMs === null ? null : pencePerServiceMs(processingMs, options.runs?.poundsPerInstanceSecond ?? DEFAULT_POUNDS_PER_INSTANCE_SECOND);
  if (!sales || (spentPence === null && processingPence === null)) return null;
  const takings = netTakingsOf(sales);
  return { month, ...spendAlertFor(takings.pence, (spentPence ?? 0) + (processingPence ?? 0), 'cost-model', takings.otherCurrency) };
}

export function spendAlertMail(a: SpendAlert & { month: string }) {
  return {
    subject: `InFlight: cloud cost has reached ${pounds(a.thresholdPence)} this month`,
    text: [
      `Cloud cost so far in ${a.month}: ${pounds(a.costPence)} (InFlight's cost model: metered spend plus the processing service's measured time; Google's bill is the record).`,
      `Net takings so far: ${pounds(a.netTakingsPence)} (what Paddle paid out, after VAT and its fee)${a.otherCurrency ? `, not counting ${a.otherCurrency} paid out in another currency` : ''}.`,
      `The alert level is the higher of 80% of net takings or £20: ${pounds(a.thresholdPence)}.`,
      '',
      'Nothing has been switched off. Each person\'s cloud use is limited by their own runs; the service keeps running.',
      'Details: /admin, Money.',
    ].join('\n'),
  };
}

export function spendAlertRoutes(ctx: AppContext): Route[] {
  const { options, store, now, googleKeys } = ctx;
  return [{
    method: 'POST', path: '/v1/cloud/spend-alert/check', summary: 'Daily, from Cloud Scheduler only (OIDC): email the owner once a month when cloud cost reaches the higher of 80% of net takings or £20. Never a stop', auth: 'webhook',
    handler: async (req) => {
      const cfg = options.spendAlertCheck;
      if (!cfg) throw new ApiError(503, 'SPEND_ALERT_NOT_CONFIGURED', 'The spend alert email is not set up on this server.');
      const token = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1] ?? '';
      const check = await verifyGoogleIdToken(token, cfg.audience, googleKeys, now());
      if (!check.ok || check.email !== cfg.caller.toLowerCase()) throw new ApiError(401, 'UNAUTHORISED', 'Only the scheduler may call this.');
      const t = now();
      const month = new Date(t).toISOString().slice(0, 7);
      const alert = await monthSpendAlert(ctx, month, t);
      if (!alert) return { status: 200, body: { known: false, sent: false } };
      if (!alert.reached) return { status: 200, body: { known: true, reached: false, sent: false, thresholdPence: alert.thresholdPence } };
      // Once per month and level: a higher level later in the month (takings grew) emails again.
      const marker = `spend_alert_sent_${month}`;
      if (Number(await store.getSetting(marker)) >= alert.thresholdPence) return { status: 200, body: { known: true, reached: true, sent: false, already: true } };
      if (!options.mailer || !options.contactNotify) return { status: 200, body: { known: true, reached: true, sent: false, reason: 'no-mail' } };
      const r = await options.mailer.sendToOwner({ to: options.contactNotify.to, ...spendAlertMail(alert) });
      if (r.sent) await store.setSetting(marker, String(alert.thresholdPence));
      return { status: 200, body: { known: true, reached: true, sent: r.sent, ...(r.sent ? {} : { reason: r.reason }) } };
    },
  }];
}
