/**
 * Jobs and their receipts, built from the engine snapshot (pure, tested without a browser).
 *
 * The engine's own jobs (`snapshot.jobs`: import, editing your best, exports that keep running when you leave Share)
 * are read through `contractJobs`. Until the engine reports an import or edit job, the shell works it out from the
 * photos instead, so a person is never shown nothing while work is going on.
 *
 * A receipt names every photo that needs a person: files that could not be opened (with the reason), photos held for
 * you to look at, photos left as shot and photos that could not be edited. Nothing is ever quietly dropped.
 */
import { EDITING_ALL_JOB, type V3CloudTally, type V3Job, type V3JobKind, type V3Photo, type V3Snapshot } from '../contract';
import { unnamedPlaceWords } from '../../providers/v3Save';
import { isEditing } from './filters';
import { T, known, say } from './text';

export type JobState = 'running' | 'waiting' | 'paused' | 'done' | 'failed';

export interface ShellJob {
  id: string;
  title: string;
  state: JobState;
  done: number;
  total: number;
  /** Plain words for where it is: "24 of 32", "waiting", "3 of 20 · developing DSC_1.NEF". */
  status: string;
  /** The engine's job id when the engine runs it (Stop and Pause need one); absent for work read from the photos. */
  engineId?: string;
  /** Stop after the current file or photo (exports, editing your best). */
  canStop?: boolean;
  /** Pause and resume (editing your best). */
  canPause?: boolean;
  /** Work the shell runs itself (Shoot tethered): its own Stop, with no engine job behind it. */
  onStop?: () => void;
  /** The words on that Stop button (Shoot tethered: "Stop shooting" when absent). */
  stopLabel?: string;
  /** The word beside the title in place of a percentage, for work with no end (Shoot tethered: "Live"). */
  word?: string;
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
  /** A file or folder on this computer the job really wrote, for Show in folder (desktop app only). */
  reveal?: string;
}

export interface JobsView {
  running: ShellJob[];
  receipts: Receipt[];
}

const WHY: Record<NonNullable<V3CloudTally['lastFallback']>, keyof typeof T> = {
  offline: 'hybridWhyOffline', timeout: 'hybridWhyTimeout', refused: 'hybridWhyRefused', error: 'hybridWhyError', 'switched-off': 'hybridWhySwitchedOff', 'no-runs': 'hybridWhyNoRuns',
};

/** "12 in the cloud, 4 on this device — connection lost": the counts, and why some came back, never more. */
export function cloudSummary(cloud: V3CloudTally): string {
  const line = say('jobCloudSummary', { cloud: cloud.returned, device: cloud.onDevice + cloud.fellBack.length });
  return cloud.fellBack.length && cloud.lastFallback ? say('hybridWithReason', { line, why: T[WHY[cloud.lastFallback]] }) : line;
}

export const percentOf = (done: number, total: number) => (total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : 0);

/** All running work as one figure for the progress line along the Jobs bar: every counted step of every running job.
 * Null when nothing is running or no running job knows its size yet (the line then shows a still, part-filled stripe). */
export function overallPercent(running: readonly Pick<ShellJob, 'done' | 'total'>[]): number | null {
  let done = 0, total = 0;
  for (const job of running) if (job.total > 0) { done += Math.min(job.done, job.total); total += job.total; }
  return total > 0 ? percentOf(done, total) : null;
}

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

function editJob(photos: readonly V3Photo[], paused = false): { job: ShellJob | null; receipt: Receipt | null } {
  // A pick edited by hand is not part of "Editing your best": preparing the photo on screen is not a batch job, and a
  // photo opened as shot was not edited, so neither is shown or counted here.
  const picks = photos.filter((photo) => photo.picked && photo.edit.byHand !== true);
  if (picks.length === 0) return { job: null, receipt: null };
  const settled = picks.filter((photo) => SETTLED.has(photo.edit.status));
  if (picks.some((photo) => isEditing(photo.edit.status))) {
    const done = settled.length;
    // Pause and Stop always work here too (owner, 2 Dec: "can't pause or quit the job"): they act on all background editing
    // of picks (EDITING_ALL_JOB), whatever started it, as the engine's own job's do.
    return {
      job: {
        id: 'edit', title: T.jobEdit, state: paused ? 'paused' : 'running', done, total: picks.length,
        status: paused ? T.jobPausedWord : say('jobOf', { done, total: picks.length }),
        engineId: EDITING_ALL_JOB, canStop: true, canPause: true,
      },
      receipt: null,
    };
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

const KIND_TITLE: Record<V3JobKind, () => string> = {
  import: () => T.jobImport, 'edit-best': () => T.jobEdit, export: () => T.jobExport, video: () => T.jobVideo, share: () => T.jobShare,
  'learn-style': () => T.styleJobName, batch: () => T.chSelectionLabel, merge: () => T.combineJob,
};

/** A finished job's receipt title, worded like the shell's own ("Import done · 2 read"); a named job keeps its name. */
function engineReceiptTitle(job: V3Job): string {
  if (job.name) return job.name;
  const failed = job.failed.length;
  if (job.kind === 'import') return say('jobImportDone', { count: Math.max(0, job.done - failed) });
  if (job.kind === 'edit-best') return say('jobEditDone', { count: Math.max(0, job.done - job.held.length - failed) });
  return T.jobExport;
}

/** Share counts only files actually written or handed to the browser, not processed panels or failed ZIP parts. */
function shareWritten(job: Pick<V3Job, 'saved' | 'total'>): number {
  return Math.min(job.saved?.count ?? 0, job.total);
}

/** The Formats/Carousel status line when it has no more specific format-and-photo receipt. */
export function shareSaveProgressWords(job: Pick<V3Job, 'status' | 'done' | 'total' | 'saved' | 'step' | 'waitingFor'>): string {
  if (job.status === 'running' && job.step === 'waiting' && job.waitingFor === 'export') return `${T.statusQueued} · ${T.jobWaitingExport}`;
  if (job.status === 'running' || job.status === 'paused') return say('saveProgress', { done: job.done, total: job.total });
  const count = shareWritten(job);
  if (job.status === 'stopped') return say('saveStopped', { count });
  return count > 0 ? say('saveDone', { count }) : T.savedNothing;
}

function engineSummary(job: V3Job): string {
  const failed = job.failed.length;
  if (job.kind === 'import') {
    const read = Math.max(0, job.done - failed);
    return failed > 0 ? say('receiptImport', { read, failed }) : say('receiptImportClean', { read });
  }
  if (job.kind === 'edit-best') {
    const left = job.held.length;
    return say('receiptEdit', { ready: Math.max(0, job.done - left - failed), left, failed });
  }
  // A Share save counts files (every chosen format of every photo), never photos.
  // It counts only the files really written (or handed to the browser), as the engine recorded them in `saved`.
  if (job.kind === 'share') return say('receiptShare', { saved: shareWritten(job), total: job.total });
  // A Share video is one file: its receipt says it was saved, or why not (the reason is also its item).
  if (job.kind === 'video') {
    if (job.status === 'stopped') return T.videoErrCancelled;
    return failed > 0 ? known(job.failed[0].message) ?? T.videoErrFailed : T.videoSaved;
  }
  // Learning reads files and saves nothing: its receipt says how far it got; the summary is in Settings.
  if (job.kind === 'learn-style') return job.status === 'stopped' ? say('styleStoppedAt', { done: job.done, total: job.total }) : T.styleJobDone;
  // Several photos changed at once (Set subject…, Apply edits to selected…): how many; its notes say what.
  if (job.kind === 'batch') return say('bulkReceipt', { count: job.total });
  // A photo made from several (a panorama, a focus stack): one new photo, or nothing; its notes and item say the rest.
  if (job.kind === 'merge') return job.status === 'stopped' ? T.combineStopped : failed > 0 ? T.combineNotAdded : T.combineAdded;
  return say('jobOf', { done: job.done, total: job.total });
}

/** What a running job is doing, in words: "3 of 20", then the step and photo, or what it waits for. */
export function runningStatus(raw: Pick<V3Job, 'status' | 'done' | 'total' | 'step' | 'waitingFor' | 'currentName'>): { state: JobState; status: string } {
  if (raw.status === 'paused') return { state: 'paused', status: T.jobPausedWord };
  const base = say('jobOf', { done: raw.done, total: raw.total });
  if (raw.step === 'waiting') {
    const why = raw.waitingFor === 'detail' ? T.jobWaitingDetail : raw.waitingFor === 'export' ? T.jobWaitingExport
      : raw.waitingFor === 'edit' ? T.jobWaitingEdit : T.jobWaiting;
    return { state: 'waiting', status: `${base} · ${why}` };
  }
  const name = raw.currentName;
  if (name && raw.step) {
    const key = raw.step === 'developing' ? 'jobStepDeveloping' : raw.step === 'editing' ? 'jobStepEditing' : 'jobStepSaving';
    return { state: 'running', status: `${base} · ${say(key, { name })}` };
  }
  return { state: 'running', status: base };
}

/** The engine's own jobs (snapshot.jobs, package P1): import receipts, editing your best and exports. */
export function contractJobs(snapshot: V3Snapshot): { jobs: ShellJob[]; receipts: Receipt[]; kinds: Set<V3JobKind> } {
  const list: readonly V3Job[] = Array.isArray(snapshot.jobs) ? snapshot.jobs : [];
  const jobs: ShellJob[] = [];
  const receipts: Receipt[] = [];
  const kinds = new Set<V3JobKind>();
  for (const raw of list) {
    if (!raw || typeof raw.id !== 'string') continue;
    kinds.add(raw.kind);
    const title = raw.name ?? (KIND_TITLE[raw.kind] ?? KIND_TITLE.export)();
    const done = Number.isFinite(raw.done) ? raw.done : 0;
    const total = Number.isFinite(raw.total) ? raw.total : 0;
    if (raw.status === 'running' || raw.status === 'paused') {
      const { state, status } = runningStatus({ ...raw, done, total });
      // The bar moves inside one large photo too (part of the current item), never a frozen 0%.
      const part = Number.isFinite(raw.part) && raw.part! > 0 && done < total ? Math.min(0.99, raw.part!) : 0;
      jobs.push({
        id: raw.id, title, state, done: done + part, total, status,
        engineId: raw.id, canStop: raw.kind === 'import' || raw.kind === 'export' || raw.kind === 'share' || raw.kind === 'edit-best' || raw.kind === 'learn-style' || raw.kind === 'merge', canPause: raw.kind === 'import' || raw.kind === 'edit-best',
      });
      continue;
    }
    const failed = raw.failed ?? [];
    const held = raw.held ?? [];
    const heldReason = raw.kind === 'edit-best' ? T.receiptLeftAsShot : T.receiptHeldPhoto;
    const failedReason = raw.kind === 'import' ? T.receiptCouldNotOpen : raw.kind === 'video' ? T.videoErrFailed
      : raw.kind === 'share' ? T.msgShareCouldNotDraw : raw.kind === 'learn-style' ? T.styleErrFailed : T.receiptCouldNotEdit;
    // A save says "saved" only for files really written (apps) or handed to the browser (web), and where. A save
    // job that ended without saving anything says so plainly, and is not a tick (D1: the desktop app once said
    // "✓ Share · 1 photos" with no file written).
    const saves = raw.kind === 'export' || raw.kind === 'video' || raw.kind === 'share';
    const saved = saves && raw.saved && raw.saved.count > 0 ? raw.saved : null;
    const savedNothing = saves && !saved && raw.status !== 'stopped';
    // No folder to name: a browser's downloads, or (phone and tablet apps) wherever the person chose in each Save dialog.
    const where = saved ? (saved.where ? say('savedIn', { place: saved.where }) : T[unnamedPlaceWords()]) : null;
    const cloud = raw.cloud;
    receipts.push({
      id: raw.id, title: engineReceiptTitle(raw), summary: savedNothing && (raw.kind !== 'video' || failed.length === 0) ? T.savedNothing : engineSummary(raw),
      notes: [
        ...(where ? [where] : []),
        ...(raw.status === 'stopped' ? [T.jobStoppedWord] : []),
        ...(held.length && raw.kind !== 'edit-best' ? [say('receiptHeld', { count: held.length })] : []),
        // A Share save lists what it saved, one line per format.
        ...(Array.isArray(raw.notes) ? raw.notes.filter((line) => typeof line === 'string') : []),
        // Where its photos ran: never more than the counts show.
        ...(cloud ? [cloudSummary(cloud)] : []),
      ],
      items: [
        // A photo made from several gives its reason in words already (why nothing was made, and about which photo).
        ...failed.map((item) => ({ photoId: item.id, name: item.name ?? '', reason: known(item.message) ?? (raw.kind === 'merge' && item.message ? item.message : failedReason) })),
        ...held.map((item) => ({ photoId: item.id, name: item.name ?? '', reason: heldReason })),
        // Made on this device after the service could not: named with the service's own reason, never dropped.
        ...(cloud?.fellBack ?? []).map((item) => ({ photoId: item.id, name: item.name, reason: say('jobCloudFellBack', { reason: item.reason }) })),
      ],
      failed: raw.status === 'failed' || failed.length > 0 || savedNothing,
      ...(saved?.where ? { reveal: saved.where } : {}),
    });
  }
  return { jobs, receipts, kinds };
}

/** Pre-warm: "Getting your best ready · 3 of 6" while the likely picks are got ready before the person chooses. */
function prewarmJob(snapshot: V3Snapshot): ShellJob | null {
  const p = snapshot.prewarm;
  if (!p || p.total <= 0 || p.done >= p.total) return null;
  return { id: 'prewarm', title: T.jobPrewarm, state: 'running', done: p.done, total: p.total, status: say('jobOf', { done: p.done, total: p.total }) };
}

export function jobsFromSnapshot(snapshot: V3Snapshot): JobsView {
  const engine = contractJobs(snapshot);
  // The engine's own import and "editing your best" jobs replace the ones worked out from the photos, never both.
  const reading = engine.kinds.has('import') ? { job: null, receipt: null } : importJob(snapshot);
  const editing = engine.kinds.has('edit-best') ? { job: null, receipt: null } : editJob(snapshot.photos, snapshot.editingPaused === true);
  return {
    running: [reading.job, editing.job, prewarmJob(snapshot), ...engine.jobs].filter((job): job is ShellJob => job !== null),
    // Engine jobs arrive newest first; then editing, then reading.
    receipts: [...engine.receipts, editing.receipt, reading.receipt].filter((receipt): receipt is Receipt => receipt !== null),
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

/** Photos chosen in the desktop app's dialog that are still being listed (folders walked, sizes and times read). */
export interface V3Listing { done: number; total: number }

/**
 * The job shown from the moment photos are chosen until the import takes over, so a large folder never looks like
 * nothing happened. Total is 0 until the whole is known; the count is said only once it is.
 */
export function listingJob(listing: V3Listing | null): ShellJob | null {
  if (!listing) return null;
  const counted = listing.total > 0;
  return {
    id: 'listing', title: T.jobListingTitle, state: 'running', done: counted ? listing.done : 0, total: counted ? listing.total : 0,
    status: counted ? say('jobListingCount', { done: listing.done, total: listing.total }) : T.jobListingStarted,
  };
}
