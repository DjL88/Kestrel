import { hashOriginalBytes, isSameOriginalBytes, type OriginalByteSource } from './originalFileIdentity';
import type { CullingState, ImportIdentity, PhotoFrame } from './types';

/**
 * Quick add (preview `quickImport`): a photo can be added, shown and culled before its whole original has been
 * fingerprinted. Until the background check finishes the photo is "pending": it has no `originalSha256`, and it carries
 * the size, modified time and a fingerprint of the first bytes it had when it was added (`importIdentity`).
 *
 * A pending photo is never a proven identity. `undefined === undefined`, so every check that compares fingerprints must
 * refuse a pending photo explicitly (see `isFingerprintPending`), or two different pending photos would match.
 * The whole fingerprint is deferred, never skipped: export, Auto and the duplicate scan wait for it.
 */

/** How much of the start of an original is fingerprinted when it is added (the bytes already read for EXIF). */
export const IMPORT_HEAD_BYTES = 1024 * 1024;

const HEX64 = /^[0-9a-f]{64}$/;

export function isFingerprintPending(frame: Pick<PhotoFrame, 'fingerprintPending'> | null | undefined): boolean {
  return frame?.fingerprintPending === true;
}

/** A stored identity, checked as untrusted input (projects come back from disk and backups). */
export function readImportIdentity(value: unknown): ImportIdentity | null {
  if (typeof value !== 'object' || value === null) return null;
  const { size, lastModified, headSha256 } = value as Record<string, unknown>;
  if (!Number.isSafeInteger(size) || (size as number) < 0) return null;
  if (typeof lastModified !== 'number' || !Number.isFinite(lastModified) || lastModified < 0) return null;
  if (typeof headSha256 !== 'string' || !HEX64.test(headSha256)) return null;
  return { size: size as number, lastModified, headSha256 };
}

/** The fingerprint of the first IMPORT_HEAD_BYTES of an original (or all of it, when it is smaller). */
export function hashOriginalHead(source: OriginalByteSource, signal?: AbortSignal): Promise<string> {
  const size = Math.min(source.size, IMPORT_HEAD_BYTES);
  return hashOriginalBytes({ size, slice: (start, end) => source.slice(start, Math.min(end, size)) }, signal);
}

/** What the background check saw when it read the original again. */
export interface PendingObservation {
  size: number;
  /** Absent when the source cannot say (an in-memory copy). */
  lastModified?: number;
  headSha256: string;
  /** The whole original's SHA-256. */
  sha256: string;
  /** The size and modified time once the whole file had been read: a file still being copied is refused. */
  sizeAfter: number;
  lastModifiedAfter?: number;
}

export type PendingOutcome = { kind: 'checked'; sha256: string } | { kind: 'changed' };

/**
 * Accept the whole fingerprint only when the file is still the one that was added: same size, same modified time, same
 * first bytes, and unchanged while it was read. Anything else is "changed", never silently accepted.
 */
export function judgePendingOriginal(identity: ImportIdentity, seen: PendingObservation): PendingOutcome {
  const timeMatches = (time: number | undefined) => time === undefined || !identity.lastModified || time === identity.lastModified;
  if (seen.size !== identity.size || seen.sizeAfter !== identity.size) return { kind: 'changed' };
  if (!timeMatches(seen.lastModified) || !timeMatches(seen.lastModifiedAfter)) return { kind: 'changed' };
  if (!isSameOriginalBytes(identity.headSha256, seen.headSha256)) return { kind: 'changed' };
  if (!HEX64.test(seen.sha256)) return { kind: 'changed' };
  return { kind: 'checked', sha256: seen.sha256 };
}

/** The same size, modified time and first-bytes fingerprint as when the photo was added. */
export function sameImportIdentity(a: ImportIdentity | undefined, b: ImportIdentity): boolean {
  return !!a && a.size === b.size && a.lastModified === b.lastModified && a.headSha256 === b.headSha256;
}
const sameIdentity = sameImportIdentity;

/**
 * Write a check's outcome to every photo of this original that is still pending with the same identity (a virtual copy
 * shares its original). "checked" gives each one its fingerprint and clears the pending state in one update; "changed"
 * marks the photo as not the file that was added, and it stays unproven. Photos replaced or relinked since are untouched.
 */
export function applyOriginalCheck(state: CullingState, stableKey: string, identity: ImportIdentity, outcome: PendingOutcome): CullingState {
  let changed = false;
  const frames = state.frames.map((frame) => {
    if (frame.stableKey !== stableKey || !isFingerprintPending(frame) || !sameIdentity(frame.importIdentity, identity)) return frame;
    changed = true;
    if (outcome.kind === 'changed') return frame.originalMismatch ? frame : { ...frame, originalMismatch: true as const };
    const { fingerprintPending: _pending, importIdentity: _identity, originalMismatch: _mismatch, ...rest } = frame;
    return { ...rest, originalSha256: outcome.sha256 };
  });
  return changed ? { ...state, frames } : state;
}

type OriginalRef = Pick<PhotoFrame, 'stableKey' | 'originalSha256' | 'fingerprintPending' | 'importIdentity' | 'originalMismatch'>;

/**
 * Is `frame` still the same original that `source` was worked out from (a mask, tags, a cloud offer)? Same as comparing
 * fingerprints, with Quick add's pending state: a result started while the photo was pending still applies once its
 * check lands and proves the file is the one that was added, and never to a photo whose check found another file.
 * A photo that was proven when the work started never matches one that is pending now.
 */
export function sameOriginal(source: OriginalRef, frame: OriginalRef): boolean {
  if (frame.stableKey !== source.stableKey || frame.originalMismatch || source.originalMismatch) return false;
  const sourcePending = isFingerprintPending(source);
  if (isFingerprintPending(frame)) {
    const identity = readImportIdentity(source.importIdentity);
    return sourcePending && !!identity && sameIdentity(frame.importIdentity, identity);
  }
  if (sourcePending) return typeof frame.originalSha256 === 'string' && HEX64.test(frame.originalSha256);
  return frame.originalSha256 === source.originalSha256;
}

/** The originals still to check, once each, in the order the photos are in (removed and mismatched photos are not). */
export function pendingOriginals(frames: readonly PhotoFrame[]): { stableKey: string; filename: string; identity: ImportIdentity }[] {
  const seen = new Set<string>();
  const out: { stableKey: string; filename: string; identity: ImportIdentity }[] = [];
  for (const frame of frames) {
    if (!isFingerprintPending(frame) || frame.originalMismatch || frame.removedAt != null || seen.has(frame.stableKey)) continue;
    const identity = readImportIdentity(frame.importIdentity);
    if (!identity) continue;
    seen.add(frame.stableKey);
    out.push({ stableKey: frame.stableKey, filename: frame.filename, identity });
  }
  return out;
}

/**
 * Import groups for Quick add: the first photo is committed on its own, so the first tile does not wait for a whole group
 * to be read; the rest go in groups of `size`. One commit per scheduler item, as before, so a retry adds nothing twice.
 */
export function quickImportGroups<T>(items: readonly T[], size: number, firstSize = 1): T[][] {
  const width = Number.isFinite(size) ? Math.min(64, Math.max(1, Math.floor(size))) : 1;
  const first = Math.min(width, Math.max(1, Math.floor(firstSize)));
  if (!items.length) return [];
  const groups: T[][] = [items.slice(0, first)];
  for (let start = first; start < items.length; start += width) groups.push(items.slice(start, start + width));
  return groups;
}
