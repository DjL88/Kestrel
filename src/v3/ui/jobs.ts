/**
 * Jobs and their receipts, built from the engine snapshot (pure, tested without a browser).
 *
 * Today the snapshot has no job list, so the shell reads the work from what it does have: reading the photos (counts),
 * and editing the picks (each pick's edit status). When the engine adds `jobs` to the snapshot (package P1: export
 * jobs that keep running when you leave Share), they are read through `contractJobs` and shown the same way; this file
 * is the only place that needs to change if their shape differs.
 *
 * A receipt names every photo that needs a person: files that could not be opened (with the reason), photos held for
 * you to look at, photos left as shot and photos that could not be edited. Nothing is ever quietly dropped.
 */
import type { V3Photo, V3Snapshot } from '../contract';
import { isEditing } from './filters';
import { T, known, say } from './text';

export type JobState = 'running' | 'waiting' | 'done' | 'failed';

export interface ShellJob {
  id: string;
  title: string;
  state: JobState;
  done: number;
  total: number;
  /** Plain words for where it is: "24 of 32", "waiting". */
  status: string;
}

export interface ReceiptItem { photoId?: string; name: string; reason: string }

export interface Receipt {
  id: string;
  title: string;
  summary: string;
  /** Extra lines, such as "9 held for you to look at". */
  notes: string[];
  items: ReceiptItem[];
  failed: boolean;
}

export interface JobsView {
  running: ShellJob[];
  receipts: Receipt[];
}

/** The shape the engine's own jobs are read in, once the snapshot carries them (see the file comment). */
export interface ContractJobLike {
  id: string;
  label?: string;
  done: number;
  total: number;
  state: string;
  failed?: { id?: string; name?: string; message?: string }[];
  held?: { id?: string; name?: string }[];
  summary?: string;
}

export const percentOf = (done: number, total: number) => (total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : 0);

const SETTLED = new Set(['ready', 'left-as-shot', 'failed']);

function importJob(snapshot: V3Snapshot): { job: ShellJob | null; receipt: Receipt | null } {
  const { total, measured, arriving, unreadable } = snapshot.counts;
  if (total <= 0) return { job: null, receipt: null };
  const done = measured + unreadable;
  if (arriving > 0 || snapshot.importing) {
    return { job: { id: 'import', title: T.jobImport, state: 'running', done, total, status: say('jobOf', { done, total }) }, receipt: null };
  }
  const cannot = snapshot.photos.filter((photo) => photo.stage === 'unreadable');
  const held = snapshot.photos.filter((photo) => photo.stage === 'measured' && photo.tier === 'review' && photo.decision === null);
  const items: ReceiptItem[] = [
    ...cannot.map((photo) => ({ photoId: photo.id, name: photo.name, reason: known(photo.problem) ?? T.receiptCouldNotOpen })),
    ...held.map((photo) => ({ photoId: photo.id, name: photo.name, reason: T.receiptHeldPhoto })),
  ];
  const read = total - cannot.length;
  return {
    job: null,
    receipt: {
      id: 'import',
      title: say('jobImportDone', { count: read }),
      summary: cannot.length > 0 ? say('receiptImport', { read, failed: cannot.length }) : say('receiptImportClean', { read }),
      notes: held.length > 0 ? [say('receiptHeld', { count: held.length })] : [],
      items,
      failed: cannot.length > 0,
    },
  };
}

function editJob(photos: readonly V3Photo[]): { job: ShellJob | null; receipt: Receipt | null } {
  const picks = photos.filter((photo) => photo.picked);
  if (picks.length === 0) return { job: null, receipt: null };
  const settled = picks.filter((photo) => SETTLED.has(photo.edit.status));
  if (picks.some((photo) => isEditing(photo.edit.status))) {
    const done = settled.length;
    return { job: { id: 'edit', title: T.jobEdit, state: 'running', done, total: picks.length, status: say('jobOf', { done, total: picks.length }) }, receipt: null };
  }
  if (settled.length === 0) return { job: null, receipt: null };
  const left = settled.filter((photo) => photo.edit.status === 'left-as-shot');
  const failed = settled.filter((photo) => photo.edit.status === 'failed');
  const ready = settled.length - left.length - failed.length;
  return {
    job: null,
    receipt: {
      id: 'edit',
      title: say('jobEditDone', { count: ready }),
      summary: say('receiptEdit', { ready, left: left.length, failed: failed.length }),
      notes: [],
      items: [
        ...left.map((photo) => ({ photoId: photo.id, name: photo.name, reason: known(photo.edit.auto?.reason) ?? T.receiptLeftAsShot })),
        ...failed.map((photo) => ({ photoId: photo.id, name: photo.name, reason: known(photo.edit.message) ?? T.receiptCouldNotEdit })),
      ],
      failed: failed.length > 0,
    },
  };
}

/** The engine's own jobs, when the snapshot has them. */
export function contractJobs(snapshot: V3Snapshot): { jobs: ShellJob[]; receipts: Receipt[] } {
  const list = (snapshot as V3Snapshot & { jobs?: unknown }).jobs;
  if (!Array.isArray(list)) return { jobs: [], receipts: [] };
  const jobs: ShellJob[] = [];
  const receipts: Receipt[] = [];
  for (const raw of list as ContractJobLike[]) {
    if (!raw || typeof raw.id !== 'string') continue;
    const title = raw.label ?? T.jobExport;
    const done = Number.isFinite(raw.done) ? raw.done : 0;
    const total = Number.isFinite(raw.total) ? raw.total : 0;
    if (raw.state === 'running' || raw.state === 'waiting') {
      jobs.push({ id: raw.id, title, state: raw.state, done, total, status: raw.state === 'waiting' ? T.jobWaiting : say('jobOf', { done, total }) });
      continue;
    }
    const failed = raw.failed ?? [];
    const held = raw.held ?? [];
    receipts.push({
      id: raw.id, title, summary: raw.summary ?? say('jobOf', { done, total }),
      notes: held.length ? [say('receiptHeld', { count: held.length })] : [],
      items: [
        ...failed.map((item) => ({ photoId: item.id, name: item.name ?? '', reason: item.message ?? T.receiptCouldNotEdit })),
        ...held.map((item) => ({ photoId: item.id, name: item.name ?? '', reason: T.receiptHeldPhoto })),
      ],
      failed: raw.state === 'failed' || failed.length > 0,
    });
  }
  return { jobs, receipts };
}

export function jobsFromSnapshot(snapshot: V3Snapshot): JobsView {
  const reading = importJob(snapshot);
  const editing = editJob(snapshot.photos);
  const engine = contractJobs(snapshot);
  return {
    running: [reading.job, editing.job, ...engine.jobs].filter((job): job is ShellJob => job !== null),
    // Newest work first: engine jobs (exports), then editing, then reading.
    receipts: [...engine.receipts.reverse(), editing.receipt, reading.receipt].filter((receipt): receipt is Receipt => receipt !== null),
  };
}

/** Identifies a finished receipt, so the Jobs button keeps its Done or Failed mark until the receipts are opened. */
export function receiptSignature(receipt: Receipt): string {
  return `${receipt.id}|${receipt.summary}|${receipt.notes.join('|')}`;
}

/** The mark on the Jobs button: failed beats done; null when every receipt has been seen. */
export function jobsMarker(view: JobsView, seen: ReadonlySet<string>): 'done' | 'failed' | null {
  const unseen = view.receipts.filter((receipt) => !seen.has(receiptSignature(receipt)));
  if (unseen.length === 0) return null;
  return unseen.some((receipt) => receipt.failed) ? 'failed' : 'done';
}
