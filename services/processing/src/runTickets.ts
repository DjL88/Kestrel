/**
 * Cloud-run tickets at the processing service (src/core/runTicket.ts has the whole flow). A request may carry the shared
 * token (the owner's own tools, tests) or a TICKET from the control plane: its Ed25519 signature is checked against the
 * pinned keys, then its expiry and stage. Photos are counted per ticket on this instance and never beyond its count.
 * After each photo the service adds what it did (the photo, and its share of this instance's time) to a usage report,
 * which goes to the control plane every few seconds, signed with the shared usage secret. Nothing about the photo
 * itself is in it: only the ticket's key, a count and milliseconds.
 */
import { createHash, createHmac } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { CreditStage } from '../../../src/core/credits';
import { openEnvelope, type PinnedKeys } from '../../../src/core/signedEnvelope';
import { decodeTicketHeader, parseRunTicket, RUN_TICKET_HEADER, type RunTicket, type RunUsage } from '../../../src/core/runTicket';

export type Admission = { kind: 'token' } | { kind: 'ticket'; ticket: RunTicket };
export interface Refusal { status: number; code: string; message: string }

/** `kcp-2026-11=<base64>,kcp-2027-01=<base64>`: the control plane's public keys (as VITE_KESTREL_GRANT_KEYS). */
export function parsePinnedKeys(text: string | undefined): PinnedKeys {
  const out: Record<string, string> = {};
  for (const part of (text ?? '').split(',')) {
    const at = part.indexOf('=');
    if (at <= 0) continue;
    const id = part.slice(0, at).trim();
    const key = part.slice(at + 1).trim();
    if (/^[A-Za-z0-9._-]{1,64}$/.test(id) && /^[A-Za-z0-9+/]{43}=$/.test(key)) out[id] = key;
  }
  return out;
}

/** The control plane's usage endpoint signs like its billing webhook: `t=<seconds>,v1=<hex hmac of "t.body">`. */
export const signUsage = (body: string, secret: string, nowMs: number) => {
  const t = Math.floor(nowMs / 1000);
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
};

export interface UsageSink { add(key: string, photos: number, serviceMs: number): void }

/** Collects usage per ticket and sends it every `everyMs`; a failed send is kept and tried again (bounded). */
export class UsageReporter implements UsageSink {
  private pending = new Map<string, RunUsage>();
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(private readonly o: { url: string; secret: string; fetch?: typeof fetch; now?: () => number; everyMs?: number; signatureHeader?: string }) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.flush(); }, this.o.everyMs ?? 5_000);
    this.timer.unref?.();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  add(key: string, photos: number, serviceMs: number) {
    const was = this.pending.get(key) ?? { key, photos: 0, serviceMs: 0 };
    was.photos += Math.max(0, Math.floor(photos));
    was.serviceMs += Math.max(0, Math.round(serviceMs));
    this.pending.set(key, was);
  }

  /** Sends what is waiting. True when nothing was waiting or the control plane took it. */
  async flush(): Promise<boolean> {
    if (this.pending.size === 0) return true;
    const reports = [...this.pending.values()].slice(0, 500);
    for (const r of reports) this.pending.delete(r.key);
    const body = JSON.stringify({ reports });
    try {
      const response = await (this.o.fetch ?? fetch)(this.o.url, {
        method: 'POST', body,
        headers: { 'content-type': 'application/json', [this.o.signatureHeader ?? 'x-inflight-signature']: signUsage(body, this.o.secret, (this.o.now ?? Date.now)()) },
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok || response.status === 400) return response.ok; // 400: a report it can never take; not resent
      throw new Error(String(response.status));
    } catch {
      // Put them back (merged with anything newer) so the next flush tries again; never more than 5,000 keys held.
      for (const r of reports) if (this.pending.size < 5_000) this.add(r.key, r.photos, r.serviceMs);
      return false;
    }
  }
}

interface Seen { ticket: RunTicket; photos: Set<string> }

export class TicketGate {
  private readonly seen = new Map<string, Seen>();
  /** Photos claimed by a request still running: not paid for if that request fails. */
  private readonly pendingNew = new Set<string>();
  private inFlight = 0;
  constructor(private readonly o: { keys: PinnedKeys; usage: UsageSink; now?: () => number }) {}
  private now() { return (this.o.now ?? Date.now)(); }

  /** A ticket from the request header, checked (signature, expiry, one of `stages`), or a refusal. */
  async admit(req: IncomingMessage, stages: readonly CreditStage[]): Promise<Admission | Refusal> {
    const header = req.headers[RUN_TICKET_HEADER];
    const envelope = decodeTicketHeader(typeof header === 'string' ? header : null);
    if (!envelope) return { status: 401, code: 'UNAUTHORISED', message: 'This app is not allowed to use this service.' };
    const opened = await openEnvelope(envelope, this.o.keys);
    if (!('payload' in opened)) return { status: 401, code: 'TICKET_INVALID', message: 'This cloud-run ticket could not be checked.' };
    const ticket = parseRunTicket(opened.payload, this.now());
    if (!ticket) return { status: 401, code: 'TICKET_EXPIRED', message: 'This cloud-run ticket has expired. Ask for a new one.' };
    if (!stages.includes(ticket.stage)) return { status: 403, code: 'TICKET_STAGE', message: 'This cloud-run ticket is for other work.' };
    this.sweep();
    return { kind: 'ticket', ticket };
  }

  /**
   * Count one photo against the ticket before the work. `photo` names it (a digest of the preview for the subject models,
   * so a photo's four model calls are one photo; a fresh id for anything else). False: the ticket is used up.
   */
  claim(a: Admission, photo: string): boolean {
    if (a.kind !== 'ticket') return true;
    let s = this.seen.get(a.ticket.key);
    if (!s) { s = { ticket: a.ticket, photos: new Set() }; this.seen.set(a.ticket.key, s); }
    if (s.photos.has(photo)) return true;
    if (s.photos.size >= a.ticket.count) return false;
    s.photos.add(photo);
    this.pendingNew.add(`${a.ticket.key}|${photo}`);
    return true;
  }
  /** The work failed: a photo claimed by this request and not yet reported is not paid for. */
  unclaim(a: Admission, photo: string) {
    if (a.kind !== 'ticket' || !this.pendingNew.delete(`${a.ticket.key}|${photo}`)) return;
    this.seen.get(a.ticket.key)?.photos.delete(photo);
  }

  /** Start timing one request's work; the returned function records it (its share of the instance's time). */
  begin(a: Admission, photo: string): (ok: boolean) => void {
    this.inFlight += 1;
    const sharing = this.inFlight;
    const t0 = performance.now();
    return (ok) => {
      this.inFlight = Math.max(0, this.inFlight - 1);
      if (a.kind !== 'ticket') return;
      if (!ok) { this.unclaim(a, photo); return; }
      const isNew = this.pendingNew.delete(`${a.ticket.key}|${photo}`);
      // Requests running together share the instance, so each adds its share of the time, not the whole of it.
      this.o.usage.add(a.ticket.key, isNew ? 1 : 0, (performance.now() - t0) / Math.max(1, sharing));
    };
  }

  private sweep() {
    const t = this.now();
    for (const [key, s] of this.seen) if (s.ticket.expiresMs <= t) this.seen.delete(key);
  }
}

/** A stable name for one preview, so a photo's model calls count once. */
export const photoDigest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export const isRefusal = (x: Admission | Refusal): x is Refusal => 'status' in x;
