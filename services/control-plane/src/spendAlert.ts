/**
 * The owner's spend alert (1 Dec 2026): tell the owner when the month's Google Cloud cost reaches the HIGHER of 80% of
 * the month's net takings or £20. It is an alert only. Nothing is switched off: the owner's rule is "never hard stop
 * the full service"; each person's own runs are what limit their cloud use.
 *
 * Net takings are what Paddle paid out to InFlight (`netPence` on each recorded sale: after the buyer's VAT, which Paddle
 * handles as merchant of record, and after Paddle's fee). Only pounds are added up; a payout in another currency is
 * counted apart, never converted. A refunded sale counts as nothing. Pure: whole pence in, whole pence out.
 */
import type { TransactionRecord } from './commerce/records.ts';

export const SPEND_ALERT_FLOOR_PENCE = 2000;
export const SPEND_ALERT_SHARE_OF_NET = 0.8;

export interface SpendAlert {
  /** The month's net takings in pounds (pence). */
  netTakingsPence: number;
  /** The month's cloud cost so far (pence), and where that figure came from. */
  costPence: number;
  costBasis: 'billing' | 'cost-model';
  /** The higher of 80% of net takings or £20. */
  thresholdPence: number;
  reached: boolean;
  /** Sales paid out in another currency, not in `netTakingsPence`. */
  otherCurrency: number;
}

/** Net takings in pence from the month's recorded sales (GBP payouts only; refunded sales count as nothing). */
export function netTakingsOf(transactions: readonly Pick<TransactionRecord, 'status' | 'currency' | 'netPence'>[]): { pence: number; otherCurrency: number } {
  let pence = 0;
  let otherCurrency = 0;
  for (const t of transactions) {
    if (t.status === 'refunded') continue;
    if (t.currency !== 'GBP') { otherCurrency += 1; continue; }
    pence += Number.isSafeInteger(t.netPence) ? t.netPence : 0;
  }
  return { pence, otherCurrency };
}

export function spendAlertFor(netTakingsPence: number, costPence: number, costBasis: SpendAlert['costBasis'], otherCurrency = 0): SpendAlert {
  const net = Math.max(0, Math.round(netTakingsPence));
  const cost = Math.max(0, Math.round(costPence));
  const thresholdPence = Math.max(SPEND_ALERT_FLOOR_PENCE, Math.round(net * SPEND_ALERT_SHARE_OF_NET));
  return { netTakingsPence: net, costPence: cost, costBasis, thresholdPence, reached: cost >= thresholdPence, otherCurrency };
}
