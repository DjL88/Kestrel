/**
 * Engine-owned jobs (pure; jobs.test.ts): import receipts, editing your best, exports. They live in the snapshot, so the
 * Jobs bar shows name, progress, % and a plain status, and they keep going when the person leaves a place.
 */
import type { V3Job, V3JobKind, V3Photo } from '../contract';

/** Finished jobs kept as receipts (oldest go first). */
export const KEEP_FINISHED_JOBS = 20;

export function newJob(id: string, kind: V3JobKind, name: string | null, total: number, now: number): V3Job {
  return {
    id, kind, name, status: 'running', done: 0, total: Math.max(0, Math.round(total)), currentId: null, currentName: null,
    startedAt: now, endedAt: null, failed: [], held: [], files: [], originalsUntouched: true, seen: false,
  };
}

export const isFinished = (job: V3Job) => job.status === 'done' || job.status === 'failed' || job.status === 'stopped';

/** A job ended: stopped by the person, failed when nothing at all succeeded, else done. */
export function endJob(job: V3Job, now: number, stopped: boolean): V3Job {
  const failedAll = job.total > 0 && job.failed.length >= job.total;
  return { ...job, status: stopped ? 'stopped' : failedAll ? 'failed' : 'done', currentId: null, currentName: null, endedAt: now };
}

/**
 * An import's receipt from its photos: read so far (measured or unreadable), each unreadable one named with its reason.
 * It ends by itself once every photo has been read.
 */
export function importReceipt(job: V3Job, photos: readonly Pick<V3Photo, 'id' | 'name' | 'stage' | 'problem'>[], now: number): V3Job {
  const failed = photos.filter((p) => p.stage === 'unreadable').map((p) => ({ id: p.id, name: p.name, message: p.problem ?? 'problemCouldNotRead' }));
  const done = photos.filter((p) => p.stage !== 'arriving').length;
  const next: V3Job = { ...job, total: Math.max(job.total, photos.length), done, failed };
  if (!isFinished(job) && done >= next.total) return endJob(next, now, false);
  return next;
}

/** "Editing your best": progress from the photos it was asked to edit; held = left as shot (a person should look). */
export function editReceipt(job: V3Job, photos: readonly Pick<V3Photo, 'id' | 'name' | 'edit'>[], now: number, stopped = false): V3Job {
  let done = 0;
  const failed: V3Job['failed'] = [];
  const held: V3Job['held'] = [];
  let current: Pick<V3Photo, 'id' | 'name'> | null = null;
  for (const p of photos) {
    const status = p.edit.status;
    if (status === 'ready' || status === 'left-as-shot' || status === 'failed') done += 1;
    if (status === 'failed') failed.push({ id: p.id, name: p.name, message: p.edit.message ?? 'msgEditFailed' });
    if (status === 'left-as-shot') held.push({ id: p.id, name: p.name });
    if (!current && (status === 'developing' || status === 'editing')) current = p;
  }
  const next: V3Job = { ...job, done, failed, held, currentId: current?.id ?? null, currentName: current?.name ?? null };
  if (isFinished(job)) return { ...next, status: job.status, endedAt: job.endedAt, currentId: null, currentName: null };
  if (stopped) return endJob(next, now, true);
  if (done >= job.total) return endJob(next, now, false);
  return next;
}

/** Newest first, with only the latest KEEP_FINISHED_JOBS finished receipts kept. */
export function trimJobs(jobs: readonly V3Job[]): V3Job[] {
  const sorted = [...jobs].sort((a, b) => b.startedAt - a.startedAt || (a.id < b.id ? 1 : -1));
  let finished = 0;
  return sorted.filter((job) => !isFinished(job) || (finished += 1) <= KEEP_FINISHED_JOBS);
}
