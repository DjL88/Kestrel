/**
 * Cloud runs for the processing service (src/core/runTicket.ts; runLedger.ts): reserve before a batch, the service's
 * own usage report, settle at the end. Off unless the server has both cloud runs (`credits`) and `runs` configured.
 * Never a service-wide stop: a person without runs gets no ticket and their app does the work on the device.
 */
import type { Route } from './http.ts';
import { z } from 'zod';
import { creditsFor, readCreditRules, type CreditStage } from '../../../src/core/credits.ts';
import { encodeTicketHeader, parseUsageReport, RUN_TICKET_KIND, RUN_TICKET_MAX_COUNT, RUN_TICKET_TTL_MS, type RunTicket } from '../../../src/core/runTicket.ts';
import { sha256Hex, signEnvelope, verifyWebhook } from './crypto.ts';
import { ApiError, parseJson } from './http.ts';
import type { AppContext } from './appContext.ts';
import { readWallet, refundCredits, spendCredits, type CreditDeps } from './creditAllowance.ts';
import { keptFor, recordUsage, type RunReservation } from './runLedger.ts';

const STAGES = ['analyse', 'preview', 'save', 'tiff16'] as const;
const RunKey = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/);
const ReserveBody = z.object({
  key: RunKey, stage: z.enum(STAGES), count: z.number().int().min(1).max(RUN_TICKET_MAX_COUNT),
  megapixels: z.number().positive().max(1000).optional(),
}).strict();
const SettleBody = z.object({ key: RunKey }).strict();
/** The header the processing service signs its usage report with (HMAC, `t=..,v1=..`, as the billing webhook). */
export const RUN_USAGE_SIGNATURE_HEADER = 'x-inflight-signature';

export function runRoutes(ctx: AppContext): Route[] {
  const { options, config, store, now, bearer, accountCloudPlan } = ctx;

  const setUp = () => {
    const credits = options.credits;
    const runs = options.runs;
    if (!credits || !runs) throw new ApiError(503, 'RUNS_NOT_CONFIGURED', 'Cloud runs are not set up on this server yet. Work on your device carries on as normal.');
    const rules = readCreditRules(credits.rules);
    const deps: CreditDeps = { months: credits.months, balance: options.cloudBalance, rules };
    return { runs, rules, deps };
  };
  const who = async (accountId: string) => {
    const plan = await accountCloudPlan(accountId);
    const verified = (await store.getAccount(accountId))?.status === 'active';
    const billing = plan === 'basic' ? 'monthly' as const : (await options.subscriptionBilling?.(accountId)) ?? 'monthly';
    return { plan, verified, billing };
  };
  const ticketFor = (r: RunReservation, issuedMs: number): RunTicket => ({
    kind: RUN_TICKET_KIND, v: 1, key: r.key, account: sha256Hex(r.accountId), stage: r.stage, count: r.count, runsEach: r.runsEach,
    issuedMs, expiresMs: r.expiresMs,
  });
  /** Keep the runs for the photos done, give the rest back. Idempotent: each step is keyed, so a retry changes nothing. */
  const settleOne = async (deps: CreditDeps, r: RunReservation, nowMs: number) => {
    if (r.keptRuns !== null) return r.keptRuns;
    const kept = keptFor(r);
    const { plan, verified, billing } = await who(r.accountId);
    await refundCredits(deps, r.accountId, `runs:${r.key}`);
    if (kept > 0) await spendCredits(deps, r.accountId, plan, verified, kept, `runs:${r.key}:kept`, nowMs, billing);
    await options.runs!.reservations.settle(r.key, kept);
    return kept;
  };

  return [
    {
      method: 'POST', path: '/v1/me/runs/reserve', summary: 'Reserve cloud runs for a batch (count photos of one stage) and get a signed ticket for the processing service. No runs: no ticket; the app works on the device', auth: 'user', body: ReserveBody,
      handler: async (req) => {
        const claims = await bearer(req);
        const body = parseJson(ReserveBody, req.rawBody);
        const { runs, rules, deps } = setUp();
        const stage = body.stage as CreditStage;
        if ((stage === 'save' || stage === 'tiff16') && !rules.cloudExports) {
          throw new ApiError(403, 'CLOUD_SAVES_OFF', 'Full-size saves are made on this device for now. Cloud runs cover checking and culling.');
        }
        const t = now();
        // Anything of this person's past its expiry is settled first, so its unused runs are back before this charge.
        for (const old of await runs.reservations.expiredFor(claims.sub, t)) await settleOne(deps, old, t);
        const had = await runs.reservations.get(body.key);
        if (had && had.accountId !== claims.sub) throw new ApiError(409, 'RUN_KEY_TAKEN', 'Choose another reservation key.');
        if (had && had.keptRuns !== null) throw new ApiError(409, 'RUN_KEY_SETTLED', 'This reservation is already settled. Reserve again with a new key.');
        const runsEach = creditsFor({ stage, megapixels: body.megapixels ?? null }, rules);
        const { plan, verified, billing } = await who(claims.sub);
        const spent = await spendCredits(deps, claims.sub, plan, verified, runsEach * body.count, `runs:${body.key}`, t, billing);
        if (!spent.ok) {
          const wallet = await readWallet(deps, claims.sub, plan, verified, t, billing);
          throw new ApiError(402, 'NOT_ENOUGH_RUNS', `Not enough cloud runs: this needs ${runsEach * body.count} and you have ${wallet.total}. Top up, or do it on this device.`);
        }
        const reservation = had ?? await runs.reservations.create({
          key: body.key, accountId: claims.sub, stage, count: body.count, runsEach, expiresMs: t + RUN_TICKET_TTL_MS,
        });
        const envelope = signEnvelope(ticketFor(reservation, reservation.expiresMs - RUN_TICKET_TTL_MS), config.signingKey);
        return { status: 200, body: { ticket: envelope, header: encodeTicketHeader(envelope), runs: runsEach * reservation.count, runsEach, expiresMs: reservation.expiresMs } };
      },
    },
    {
      method: 'POST', path: '/v1/me/runs/settle', summary: 'End a batch: keep the runs for the photos the service did and give the rest back (once)', auth: 'user', body: SettleBody,
      handler: async (req) => {
        const claims = await bearer(req);
        const body = parseJson(SettleBody, req.rawBody);
        const { runs, deps } = setUp();
        const r = await runs.reservations.get(body.key);
        if (!r || r.accountId !== claims.sub) throw new ApiError(404, 'RUN_KEY_UNKNOWN', 'There is no such reservation.');
        const kept = await settleOne(deps, r, now());
        return { status: 200, body: { key: r.key, photos: r.photos, keptRuns: kept, returnedRuns: r.count * r.runsEach - kept } };
      },
    },
    {
      method: 'POST', path: '/v1/cloud/runs/usage', summary: 'The processing service reports photos done and its measured seconds per ticket (signed by the service)', auth: 'webhook',
      handler: async (req) => {
        const runs = options.runs;
        if (!runs) throw new ApiError(503, 'RUNS_NOT_CONFIGURED', 'Cloud runs are not set up on this server yet.');
        const signature = req.headers[RUN_USAGE_SIGNATURE_HEADER];
        if (!verifyWebhook(req.rawBody, typeof signature === 'string' ? signature : undefined, runs.usageSecret, now())) {
          throw new ApiError(401, 'USAGE_SIGNATURE_INVALID', 'Usage report signature missing, wrong or outside the replay window.');
        }
        let parsed: unknown;
        try { parsed = JSON.parse(req.rawBody); } catch { parsed = null; }
        const reports = parseUsageReport(parsed);
        if (!reports) throw new ApiError(400, 'USAGE_REPORT_INVALID', 'The usage report is not in the expected form.');
        return { status: 200, body: await recordUsage(runs.reservations, runs.meter, reports, now()) };
      },
    },
  ];
}
