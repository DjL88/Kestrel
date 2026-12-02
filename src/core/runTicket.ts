/**
 * Cloud-run tickets: how a batch of cloud work is paid for (owner, 1 Dec 2026; rules in ./credits.ts).
 *
 * 1. Reserve. Before a batch goes to the processing service, the app asks the control plane for `count` photos of one
 *    `stage` (POST /v1/me/runs/reserve). The control plane takes count × the stage's weight in runs from the person's
 *    month, rollover and wallet (all or nothing) and answers with a TICKET: this payload, signed with the control
 *    plane's Ed25519 key (./signedEnvelope.ts). No runs: no ticket, and the app does the work on the device.
 * 2. Use. The app sends the ticket (header `x-inflight-run-ticket`) instead of a shared token. The service checks the
 *    signature against its pinned keys, the expiry, and that the request is the ticket's stage, and counts photos per
 *    ticket. It reports what it actually did (photos and its own measured seconds) to the control plane.
 * 3. Settle. When the batch ends (or the ticket expires) the control plane keeps the runs for the photos the service
 *    reported and gives the rest back, and adds the measured seconds to the month's processing cost (/Admin › Money).
 *
 * The ticket names the account only by a one-way hash, never by id or email. Pure: no network, clock or storage.
 */
import type { CreditStage } from './credits';

export const RUN_TICKET_KIND = 'inflight-run-ticket';
export const RUN_TICKET_HEADER = 'x-inflight-run-ticket';
/** A ticket is good for this long; unused runs come back when it is settled or after it expires. */
export const RUN_TICKET_TTL_MS = 2 * 60 * 60 * 1000;
/** The most photos one ticket covers (a 2,000-photo shoot takes one ticket per stage). */
export const RUN_TICKET_MAX_COUNT = 5_000;

export interface RunTicket {
  kind: typeof RUN_TICKET_KIND;
  v: 1;
  /** The reservation's id: random, chosen by the app so a retried reserve is charged once. */
  key: string;
  /** sha256 of the account id, hex (lets the service tell tickets apart without knowing who). */
  account: string;
  stage: CreditStage;
  /** Photos covered. */
  count: number;
  /** Runs each photo costs at this stage (the weight in force when it was reserved). */
  runsEach: number;
  issuedMs: number;
  expiresMs: number;
}

const KEY = /^[A-Za-z0-9_-]{8,80}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const STAGES: readonly CreditStage[] = ['analyse', 'preview', 'save', 'tiff16'];
const whole = (n: unknown, lo: number, hi: number) => typeof n === 'number' && Number.isSafeInteger(n) && n >= lo && n <= hi;

export const isRunKey = (key: unknown): key is string => typeof key === 'string' && KEY.test(key);

/** A ticket payload checked field by field (after its signature is checked), or null. Expired tickets are null. */
export function parseRunTicket(value: unknown, nowMs: number): RunTicket | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.kind !== RUN_TICKET_KIND || v.v !== 1 || !isRunKey(v.key) || typeof v.account !== 'string' || !HEX64.test(v.account)) return null;
  if (!STAGES.includes(v.stage as CreditStage) || !whole(v.count, 1, RUN_TICKET_MAX_COUNT) || !whole(v.runsEach, 1, 10_000)) return null;
  if (!whole(v.issuedMs, 0, Number.MAX_SAFE_INTEGER) || !whole(v.expiresMs, 0, Number.MAX_SAFE_INTEGER)) return null;
  if ((v.expiresMs as number) <= nowMs || (v.expiresMs as number) - (v.issuedMs as number) > RUN_TICKET_TTL_MS) return null;
  return { kind: RUN_TICKET_KIND, v: 1, key: v.key, account: v.account, stage: v.stage as CreditStage, count: v.count as number, runsEach: v.runsEach as number, issuedMs: v.issuedMs as number, expiresMs: v.expiresMs as number };
}

/** The ticket travels in one header: the signed envelope as base64 JSON. */
export function encodeTicketHeader(envelope: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(envelope));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function decodeTicketHeader(header: string | null | undefined): unknown {
  if (!header || header.length > 8_192 || !/^[A-Za-z0-9+/]+={0,2}$/.test(header)) return null;
  try {
    const binary = atob(header);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch { return null; }
}

/** What the service reports for one ticket: photos it finished in the cloud and its own measured seconds for them. */
export interface RunUsage { key: string; photos: number; serviceMs: number }

export function parseUsageReport(value: unknown): RunUsage[] | null {
  const reports = (value as { reports?: unknown } | null)?.reports;
  if (!Array.isArray(reports) || reports.length === 0 || reports.length > 500) return null;
  const out: RunUsage[] = [];
  for (const r of reports) {
    const x = r as Record<string, unknown>;
    if (!isRunKey(x?.key) || !whole(x.photos, 0, RUN_TICKET_MAX_COUNT) || !whole(x.serviceMs, 0, 24 * 60 * 60 * 1000)) return null;
    out.push({ key: x.key as string, photos: x.photos as number, serviceMs: x.serviceMs as number });
  }
  return out;
}

/** Runs kept at settlement: the photos the service did, never more than the ticket covered. */
export const runsKept = (ticket: Pick<RunTicket, 'count' | 'runsEach'>, photos: number): number =>
  Math.max(0, Math.min(ticket.count, Math.floor(photos))) * ticket.runsEach;

/** Measured cost in whole pence (rounded up) from service seconds at the instance's price per second. */
export const pencePerServiceMs = (serviceMs: number, poundsPerInstanceSecond: number): number =>
  Math.ceil((Math.max(0, serviceMs) / 1000) * poundsPerInstanceSecond * 100);
