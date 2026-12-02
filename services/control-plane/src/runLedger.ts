/**
 * Cloud-run reservations for the processing service (src/core/runTicket.ts has the whole flow). A reservation is
 * charged in full when it is made (creditAllowance.ts spendCredits, all or nothing), counts the photos the service says
 * it did, and is settled once: the runs for those photos are kept, the rest are given back. Settling happens when the
 * app says the batch is over, or lazily for any of the person's reservations past their expiry.
 *
 * The service's measured seconds go to a per-month meter, which /Admin › Money adds to the cost model (the owner's
 * "spend in vs spend out" without loading Google's bill). Pure logic plus two small stores (memory and Firestore).
 */
import type { CreditStage } from '../../../src/core/credits.ts';
import { runsKept, type RunUsage } from '../../../src/core/runTicket.ts';
import type { FirestoreLike } from './firestoreStore.ts';

export interface RunReservation {
  key: string;
  accountId: string;
  stage: CreditStage;
  count: number;
  runsEach: number;
  expiresMs: number;
  /** Photos the service reported, capped at `count`. */
  photos: number;
  serviceMs: number;
  /** Runs kept at settlement (null until settled). */
  keptRuns: number | null;
}

export interface RunReservations {
  get(key: string): Promise<RunReservation | null>;
  /** Creates it, or returns the one already there under that key (a retried reserve). */
  create(r: Omit<RunReservation, 'photos' | 'serviceMs' | 'keptRuns'>): Promise<RunReservation>;
  /** Adds the service's usage; photos are capped at the count. A settled reservation takes no more. */
  addUsage(key: string, photos: number, serviceMs: number): Promise<RunReservation | null>;
  /** Marks it settled with the runs kept. False when it was already settled. */
  settle(key: string, keptRuns: number): Promise<boolean>;
  /** The account's reservations past expiry and not settled yet. */
  expiredFor(accountId: string, nowMs: number): Promise<RunReservation[]>;
}

/** The month's processing service time (ms), from the service's own reports. */
export interface ProcessingMeter {
  add(month: string, serviceMs: number): Promise<void>;
  serviceMs(month: string): Promise<number>;
}

export const monthOf = (ms: number) => new Date(ms).toISOString().slice(0, 7);

export class MemoryRunReservations implements RunReservations {
  private rows = new Map<string, RunReservation>();
  async get(key: string) { const r = this.rows.get(key); return r ? { ...r } : null; }
  async create(r: Omit<RunReservation, 'photos' | 'serviceMs' | 'keptRuns'>) {
    const had = this.rows.get(r.key);
    if (had) return { ...had };
    const row = { ...r, photos: 0, serviceMs: 0, keptRuns: null };
    this.rows.set(r.key, row);
    return { ...row };
  }
  async addUsage(key: string, photos: number, serviceMs: number) {
    const r = this.rows.get(key);
    if (!r || r.keptRuns !== null) return r ? { ...r } : null;
    r.photos = Math.min(r.count, r.photos + Math.max(0, photos));
    r.serviceMs += Math.max(0, serviceMs);
    return { ...r };
  }
  async settle(key: string, keptRuns: number) {
    const r = this.rows.get(key);
    if (!r || r.keptRuns !== null) return false;
    r.keptRuns = keptRuns;
    return true;
  }
  async expiredFor(accountId: string, nowMs: number) {
    return [...this.rows.values()].filter((r) => r.accountId === accountId && r.keptRuns === null && r.expiresMs <= nowMs).map((r) => ({ ...r }));
  }
}

export class MemoryProcessingMeter implements ProcessingMeter {
  private months = new Map<string, number>();
  async add(month: string, ms: number) { this.months.set(month, (this.months.get(month) ?? 0) + Math.max(0, ms)); }
  async serviceMs(month: string) { return this.months.get(month) ?? 0; }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const readRow = (key: string, d: Record<string, unknown>): RunReservation => ({
  key, accountId: String(d.accountId), stage: d.stage as CreditStage, count: num(d.count), runsEach: num(d.runsEach), expiresMs: num(d.expiresMs),
  photos: num(d.photos), serviceMs: num(d.serviceMs), keptRuns: d.keptRuns === null || d.keptRuns === undefined ? null : num(d.keptRuns),
});

/** `run_reservations/{key}`; `processing_meter/{YYYY-MM}`. */
export class FirestoreRunReservations implements RunReservations {
  constructor(private readonly db: FirestoreLike) {}
  private ref(key: string) { return this.db.collection('run_reservations').doc(key); }
  async get(key: string) { const s = await this.ref(key).get(); return s.exists ? readRow(key, s.data() as Record<string, unknown>) : null; }
  async create(r: Omit<RunReservation, 'photos' | 'serviceMs' | 'keptRuns'>) {
    return this.db.runTransaction(async (tx) => {
      const s = await tx.get(this.ref(r.key));
      if (s.exists) return readRow(r.key, s.data() as Record<string, unknown>);
      const row = { ...r, photos: 0, serviceMs: 0, keptRuns: null };
      tx.set(this.ref(r.key), row);
      return row;
    });
  }
  async addUsage(key: string, photos: number, serviceMs: number) {
    return this.db.runTransaction(async (tx) => {
      const s = await tx.get(this.ref(key));
      if (!s.exists) return null;
      const r = readRow(key, s.data() as Record<string, unknown>);
      if (r.keptRuns !== null) return r;
      const next = { ...r, photos: Math.min(r.count, r.photos + Math.max(0, photos)), serviceMs: r.serviceMs + Math.max(0, serviceMs) };
      tx.set(this.ref(key), next);
      return next;
    });
  }
  async settle(key: string, keptRuns: number) {
    return this.db.runTransaction(async (tx) => {
      const s = await tx.get(this.ref(key));
      if (!s.exists) return false;
      const r = readRow(key, s.data() as Record<string, unknown>);
      if (r.keptRuns !== null) return false;
      tx.set(this.ref(key), { ...r, keptRuns });
      return true;
    });
  }
  async expiredFor(accountId: string, nowMs: number) {
    const rows = await this.db.collection('run_reservations').where('accountId', '==', accountId).limit(200).get();
    return rows.docs.map((d) => readRow(d.id, d.data() as Record<string, unknown>)).filter((r) => r.keptRuns === null && r.expiresMs <= nowMs);
  }
}

export class FirestoreProcessingMeter implements ProcessingMeter {
  constructor(private readonly db: FirestoreLike) {}
  async add(month: string, ms: number) {
    const ref = this.db.collection('processing_meter').doc(month);
    await this.db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      tx.set(ref, { month, serviceMs: num((s.data() as { serviceMs?: unknown } | undefined)?.serviceMs) + Math.max(0, ms) });
    });
  }
  async serviceMs(month: string) { const s = await this.db.collection('processing_meter').doc(month).get(); return s.exists ? num((s.data() as { serviceMs?: unknown }).serviceMs) : 0; }
}

/** Apply the service's reports: photos to each reservation (unknown or settled keys are skipped), seconds to the meter. */
export async function recordUsage(store: RunReservations, meter: ProcessingMeter, reports: readonly RunUsage[], nowMs: number): Promise<{ applied: number; skipped: number }> {
  let applied = 0;
  let skipped = 0;
  for (const r of reports) {
    const row = await store.addUsage(r.key, r.photos, r.serviceMs);
    if (!row || row.keptRuns !== null) { skipped += 1; continue; }
    applied += 1;
    // The seconds are real cost whatever is charged for them, so they always go to the meter.
    await meter.add(monthOf(nowMs), r.serviceMs);
  }
  return { applied, skipped };
}

/** The runs to keep for a reservation at settlement. */
export const keptFor = (r: Pick<RunReservation, 'count' | 'runsEach' | 'photos'>) => runsKept(r, r.photos);
