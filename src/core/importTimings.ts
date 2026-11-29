/**
 * How long each step of the last import took, held in memory so the owner can copy it from Settings → Build information
 * on a release build (which has no developer tools to read `performance` measures with). Pure: the caller passes the
 * clock readings, and nothing here touches photos, file names or paths.
 *
 * The figures are wall-clock times per step. Several photos are read at once, so step totals can add up to more than
 * the import's elapsed time; the report says so rather than presenting them as a share of it. Time the import spent
 * paused, or waiting while other tasks ran, is kept apart and left out of the photos-per-minute figure.
 */

/** The steps one photo goes through on import. Never rename one: reports from different builds are compared by name. */
export const IMPORT_STAGES = [
  'load-one', // the whole read of one photo, from the import's point of view (every step below, plus waiting)
  'take-wait', // how long the import waited for a photo's read to finish when its turn came
  'read', // opening the whole original (browser, or desktop when ranged reading is unavailable)
  'head', // desktop: opening the original for ranged reading and reading its first 1 MiB
  'fingerprint-queue', // desktop: waiting for the one-at-a-time whole-file read (other photos' reads ahead of this one)
  'fingerprint-native', // desktop: once its turn came, the app reading and fingerprinting the whole original (only when it answered)
  'fingerprint', // fingerprinting the original's bytes on the page
  'exif', // reading the capture details
  'previews', // making the offline thumbnail and review copy
  'app-copy', // phone and tablet: keeping the app's own copy of a photo that cannot be reached again
  'idb-copy', // browser: keeping a copy of the original in this browser's storage so the project can reopen
] as const;

export type ImportStage = (typeof IMPORT_STAGES)[number];
export type ImportOutcome = 'done' | 'failed' | 'cancelled';

/** At most this many durations are kept per step for the median; count, total and longest stay exact beyond it. */
export const MAX_SAMPLES_PER_STAGE = 4096;

interface StageTally {
  count: number;
  totalMs: number;
  maxMs: number;
  samples: number[];
}

export interface ImportTimingLog {
  /** Clock reading (ms) when the import started. */
  startedAt: number;
  /** Clock reading when it finished; absent while it is still running. */
  endedAt?: number;
  /** Photos picked for this import (new to the project). */
  picked: number;
  /** Photos added to the project, once finished. */
  added?: number;
  outcome?: ImportOutcome;
  /** Where the photos came from, in the report's own words (see importRoute). */
  route: string;
  stages: Map<ImportStage, StageTally>;
  /** Time (ms) the import's task was paused or waiting for other tasks, not counting a wait still open. */
  waitingMs: number;
  /** Clock reading when the current wait began; absent while the task runs. */
  waitingSince?: number;
}

/** Where an import's photos came from, in the report's words. */
export function importRoute(shell: { desktop: boolean; mobile: boolean; linked: boolean }): string {
  if (shell.mobile) return 'phone or tablet app';
  if (shell.desktop) return shell.linked ? 'desktop app, linked from disk' : 'desktop app';
  return 'browser';
}

/** The operating system, roughly, from a user agent: for the report only, so Windows and Mac runs can be told apart. */
export function platformName(userAgent: string): string {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'iOS or iPadOS';
  if (/Android/i.test(userAgent)) return 'Android';
  if (/Windows/i.test(userAgent)) return 'Windows';
  if (/Mac OS X|Macintosh/i.test(userAgent)) return 'macOS';
  if (/Linux|X11|CrOS/i.test(userAgent)) return 'Linux';
  return 'unknown';
}

export function createImportTimingLog(picked: number, startedAt: number, route: string): ImportTimingLog {
  return { startedAt, picked: Math.max(0, Math.floor(picked)), route, stages: new Map(), waitingMs: 0 };
}

/**
 * The import's task was paused or set aside for other tasks (`waiting` true), or is running again (false), at `at`.
 * Repeating the same state changes nothing; a finished log is left as it is.
 */
export function markImportWaiting(log: ImportTimingLog, waiting: boolean, at: number): void {
  if (log.endedAt !== undefined || !Number.isFinite(at)) return;
  if (waiting) {
    if (log.waitingSince === undefined) log.waitingSince = Math.max(log.startedAt, at);
  } else if (log.waitingSince !== undefined) {
    log.waitingMs += Math.max(0, at - log.waitingSince);
    log.waitingSince = undefined;
  }
}

/** Add one step's duration. A finished log, an unknown step or a nonsense duration is ignored, never thrown. */
export function recordImportStage(log: ImportTimingLog, stage: ImportStage, ms: number): void {
  if (log.endedAt !== undefined || !Number.isFinite(ms) || ms < 0 || !(IMPORT_STAGES as readonly string[]).includes(stage)) return;
  let tally = log.stages.get(stage);
  if (!tally) { tally = { count: 0, totalMs: 0, maxMs: 0, samples: [] }; log.stages.set(stage, tally); }
  tally.count += 1;
  tally.totalMs += ms;
  tally.maxMs = Math.max(tally.maxMs, ms);
  if (tally.samples.length < MAX_SAMPLES_PER_STAGE) tally.samples.push(ms);
}

export function finishImportTimingLog(log: ImportTimingLog, outcome: ImportOutcome, added: number, endedAt: number): void {
  if (log.endedAt !== undefined) return;
  const end = Math.max(log.startedAt, endedAt);
  markImportWaiting(log, false, end);
  log.outcome = outcome;
  log.added = Math.max(0, Math.floor(added));
  log.endedAt = end;
}

export interface ImportStageRow {
  stage: ImportStage;
  count: number;
  meanMs: number;
  medianMs: number;
  maxMs: number;
  totalS: number;
  /** True when the median comes from the first MAX_SAMPLES_PER_STAGE durations only. */
  medianFromSample: boolean;
}

export interface ImportTimingSummary {
  picked: number;
  added?: number;
  outcome?: ImportOutcome;
  running: boolean;
  route: string;
  /** Seconds from start to finish, or to `now` while it is still running. */
  elapsedS: number;
  /** Seconds of that the import was paused or waiting while other tasks ran. */
  waitingS: number;
  /** The same two times unrounded, in milliseconds, so a short import's rate is not worked out from 0.0 s. */
  elapsedMs: number;
  waitingMs: number;
  rows: ImportStageRow[];
}

const round1 = (value: number) => Math.round(value * 10) / 10;
/** Seconds for the copied table: tenths, or hundredths under a second so a quick import does not read as 0.0 s. */
const seconds = (ms: number) => (ms > 0 && ms < 1000 ? (ms / 1000).toFixed(2) : (ms / 1000).toFixed(1));

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The log as rows in a fixed step order. `now` is used for the elapsed time of an import that is still running. */
export function summariseImportTimings(log: ImportTimingLog, now: number): ImportTimingSummary {
  const rows: ImportStageRow[] = [];
  for (const stage of IMPORT_STAGES) {
    const tally = log.stages.get(stage);
    if (!tally || !tally.count) continue;
    rows.push({
      stage,
      count: tally.count,
      meanMs: Math.round(tally.totalMs / tally.count),
      medianMs: Math.round(median(tally.samples)),
      maxMs: Math.round(tally.maxMs),
      totalS: round1(tally.totalMs / 1000),
      medianFromSample: tally.count > tally.samples.length,
    });
  }
  const end = log.endedAt ?? Math.max(log.startedAt, now);
  const openWait = log.waitingSince !== undefined ? Math.max(0, end - log.waitingSince) : 0;
  const waitingMs = Math.min(end - log.startedAt, log.waitingMs + openWait);
  return {
    picked: log.picked,
    ...(log.added !== undefined ? { added: log.added } : {}),
    ...(log.outcome ? { outcome: log.outcome } : {}),
    running: log.endedAt === undefined,
    route: log.route,
    elapsedS: round1((end - log.startedAt) / 1000),
    waitingS: round1(waitingMs / 1000),
    elapsedMs: end - log.startedAt,
    waitingMs,
    rows,
  };
}

/**
 * Photos added per minute of the time the import was actually working (elapsed less paused or waiting), or null when it
 * cannot be worked out honestly (still running, nothing added, no working time).
 */
export function photosPerMinute(summary: ImportTimingSummary): number | null {
  const workingMs = summary.elapsedMs - summary.waitingMs;
  if (summary.running || !summary.added || workingMs <= 0) return null;
  return round1((summary.added / workingMs) * 60_000);
}

/**
 * The summary as plain text to paste into a report. It is a fixed, language-neutral table (like the build revision), so
 * reports from the Windows and Mac builds can be compared line by line. No file names, paths or photo content.
 */
export function formatImportTimings(summary: ImportTimingSummary, build: { revision?: string | null; builtAt?: string | null; platform?: string } = {}): string {
  const lines = ['Kestrel import timings'];
  lines.push(`build: ${build.revision ?? 'unknown'}${build.builtAt ? ` (${build.builtAt})` : ''}`);
  if (build.platform) lines.push(`platform: ${build.platform}`);
  lines.push(`route: ${summary.route}`);
  lines.push(`photos: ${summary.picked} picked, ${summary.added ?? 'unknown'} added`);
  lines.push(`outcome: ${summary.running ? 'still running' : summary.outcome ?? 'unknown'}`);
  lines.push(`elapsed: ${seconds(summary.elapsedMs)} s`);
  lines.push(`paused or waiting for other tasks: ${summary.waitingS.toFixed(1)} s`);
  const rate = photosPerMinute(summary);
  lines.push(`photos per minute: ${rate === null ? 'unknown' : rate.toFixed(1)}${rate !== null && summary.waitingS > 0 ? ' (not counting paused or waiting time)' : ''}`);
  lines.push('');
  if (!summary.rows.length) {
    lines.push('No steps were recorded.');
  } else {
    const header = ['step', 'n', 'mean ms', 'median ms', 'max ms', 'total s'];
    const body = summary.rows.map((row) => [
      row.stage, String(row.count), String(row.meanMs), `${row.medianFromSample ? '~' : ''}${row.medianMs}`, String(row.maxMs), row.totalS.toFixed(1),
    ]);
    const widths = header.map((_, column) => Math.max(header[column].length, ...body.map((cells) => cells[column].length)));
    const line = (cells: string[]) => cells.map((cell, column) => (column === 0 ? cell.padEnd(widths[column]) : cell.padStart(widths[column]))).join('  ');
    lines.push(line(header), ...body.map(line));
    lines.push('');
    lines.push('Several photos are read at once, so step totals can add up to more than the elapsed time.');
    if (summary.rows.some((row) => row.medianFromSample)) lines.push(`~ median of the first ${MAX_SAMPLES_PER_STAGE} photos only.`);
  }
  return lines.join('\n');
}
