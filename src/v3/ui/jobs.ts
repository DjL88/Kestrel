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
import type { V3ExportedFile, V3Job, V3JobKind, V3Photo, V3Snapshot } from '../contract';
import { isDesktopApp } from '../../providers/desktopShell';
import { isEditing } from './filters';
import { T, known, say } from './text';

export type JobState = 'running' | 'waiting' | 'done' | 'failed';

export interface ShellJob {
  id: string;
  title: string;
  state: JobState;
  done: number;
  total: number;
  /** Plain words for where it is: "24 of 32", "waiting", "3 of 20 · developing DSC_1.NEF". */
  status: string;
}

/** A file a receipt can open or show in its folder (desktop app: it has a path). */
export interface ReceiptFile { name: string; path?: string; folder?: string }

export interface ReceiptItem { photoId?: string; name: string; reason: string }

export interface Receipt {
  id: string;
  title: string;
  summary: string;
  /** Extra lines, such as "9 held for you to look at". */
  notes: string[];
  items: ReceiptItem[];
  failed: boolean;
  kind?: V3JobKind;
  /** Export: the files saved, so the receipt can name them and, in the desktop app, open them or show their folder. */
  files?: ReceiptFile[];
}

export interface JobsView {
  running: ShellJob[];
  receipts: Receipt[];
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

const KIND_TITLE: Record<V3JobKind, () => string> = { import: () => T.jobImport, 'edit-best': () => T.jobEdit, export: () => T.jobExport, video: () => T.jobVideo };

/** A finished job's receipt title, worded like the shell's own ("Import done · 2 read"); a named job keeps its name. */
function engineReceiptTitle(job: V3Job): string {
  if (job.name) return job.name;
  const failed = job.failed.length;
  if (job.kind === 'import') return say('jobImportDone', { count: Math.max(0, job.done - failed) });
  if (job.kind === 'edit-best') return say('jobEditDone', { count: Math.max(0, job.done - job.held.length - failed) });
  return T.jobExport;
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
  // A Share video is one file: its receipt says it was saved, or why not (the reason is also its item).
  if (job.kind === 'video') {
    if (job.status === 'stopped') return T.videoErrCancelled;
    return failed > 0 ? known(job.failed[0].message) ?? T.videoErrFailed : T.videoSaved;
  }
  if (job.kind === 'export') {
    const files = job.files ?? [];
    return files.length ? savedWhereWords(files, isDesktopApp()) : T.savedNothing;
  }
  return say('jobOf', { done: job.done, total: job.total });
}

/**
 * Where an export's files went, in plain words (owner, 30 Nov: "I have no idea where it saved to"): the folder, in the
 * desktop app; else the browser's (or, in the desktop app without a chosen folder, the system's) Downloads.
 */
export function savedWhereWords(files: readonly Pick<V3ExportedFile, 'where' | 'folder'>[], desktop: boolean): string {
  const count = files.length;
  const folder = files.find((f) => f.where === 'folder' && f.folder)?.folder;
  if (folder) return count === 1 ? say('savedToFolderOne', { folder }) : say('savedToFolder', { count, folder });
  if (desktop) return count === 1 ? T.savedToDownloadsOne : say('savedToDownloads', { count });
  return count === 1 ? T.savedToBrowserOne : say('savedToBrowser', { count });
}

/** What a running job is doing, in words: "3 of 20", then the step and photo, or what it waits for. */
export function runningStatus(raw: Pick<V3Job, 'status' | 'done' | 'total' | 'step' | 'waitingFor' | 'currentName'>): { state: JobState; status: string } {
  if (raw.status === 'paused') return { state: 'waiting', status: T.jobWaiting };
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
      jobs.push({ id: raw.id, title, state, done: done + part, total, status });
      continue;
    }
    const failed = raw.failed ?? [];
    const held = raw.held ?? [];
    const heldReason = raw.kind === 'edit-best' ? T.receiptLeftAsShot : T.receiptHeldPhoto;
    const failedReason = raw.kind === 'import' ? T.receiptCouldNotOpen : raw.kind === 'video' ? T.videoErrFailed
      : raw.kind === 'export' ? T.receiptCouldNotSave : T.receiptCouldNotEdit;
    const files = raw.kind === 'export' ? (raw.files ?? []) : [];
    const browserSaved = files.some((f) => f.where !== 'folder') && !isDesktopApp();
    receipts.push({
      id: raw.id, title: engineReceiptTitle(raw), summary: engineSummary(raw), kind: raw.kind,
      ...(raw.kind === 'export' ? { files: files.map((f) => ({ name: f.name, ...(f.path ? { path: f.path } : {}), ...(f.folder ? { folder: f.folder } : {}) })) } : {}),
      notes: [
        ...(held.length && raw.kind !== 'edit-best' ? [say('receiptHeld', { count: held.length })] : []),
        ...(browserSaved ? [T.savedBrowserHint] : []),
      ],
      items: [
        ...failed.map((item) => ({ photoId: item.id, name: item.name ?? '', reason: known(item.message) ?? failedReason })),
        ...held.map((item) => ({ photoId: item.id, name: item.name ?? '', reason: heldReason })),
      ],
      failed: raw.status === 'failed' || failed.length > 0,
    });
  }
  return { jobs, receipts, kinds };
}

export function jobsFromSnapshot(snapshot: V3Snapshot): JobsView {
  const engine = contractJobs(snapshot);
  // The engine's own import and "editing your best" jobs replace the ones worked out from the photos, never both.
  const reading = engine.kinds.has('import') ? { job: null, receipt: null } : importJob(snapshot);
  const editing = engine.kinds.has('edit-best') ? { job: null, receipt: null } : editJob(snapshot.photos);
  return {
    running: [reading.job, editing.job, ...engine.jobs].filter((job): job is ShellJob => job !== null),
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
