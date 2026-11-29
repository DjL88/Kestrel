import { batchMayEdit } from './flightModes';
import { prioritizePhotoProcessing } from './photoProcessingOrder';
import type { PhotoFrame } from './types';

/**
 * Auto-pilot while importing (preview `flightBatchLive`, beside `flightBatch`): the photos of an import that have already
 * arrived are edited in the background while the rest are still being read, one photo at a time, best first. These are
 * the pure decisions; src/v2/engineClient/liveAutoPilot.ts runs them on the engine scheduler.
 */

/** The share of the busy time Auto-pilot may take while an import runs (measured, never guessed). */
export const LIVE_AUTO_SHARE = 0.15;
/**
 * Just above the import (11), so an allowed photo gets the next free slot between two import groups, and below anything
 * the person starts themselves (stack, panorama, HDR and denoise are 12 and up). Never 12: that ties with those.
 */
export const LIVE_AUTO_PRIORITY_IMPORTING = 11.5;
/** Once the import has ended: the same place as the background batch after an import (Auto pick at 5 runs first). */
export const LIVE_AUTO_PRIORITY_AFTER = 3;

export interface LivePick {
  /** The photo to check next, or none for now. */
  next?: PhotoFrame;
  /** Waiting photos whose file says another app already edited them: Auto-pilot leaves those alone, and says how many. */
  editedElsewhere: string[];
  /** Waiting photos not in the project yet (committed by the import, not yet shown): the queue is not finished. */
  missing: number;
  /** Waiting photos Auto-pilot could edit but the person has on screen now: they wait, and are counted if the queue ends first. */
  onScreen: string[];
}

/**
 * The next photo to check, from the project as it is now, so a star, flag or set-aside made during the import counts.
 * `pending` holds stable keys (a photo brought back after it was removed keeps its old id but not a new key). Never
 * returned: a removed photo, a hidden RAW+JPEG partner, a set-aside photo, one with any edit or edit history, one
 * edited in another app, and the photo on screen or in the selection (that one is the open-photo check's).
 */
export function nextLiveAuto(
  frames: readonly PhotoFrame[],
  pending: ReadonlySet<string>,
  options: {
    onScreen?: (frame: PhotoFrame) => boolean;
    hidden?: (frame: PhotoFrame) => boolean;
    /** Not yet: a photo whose original is still being checked waits (in the queue, uncounted) while this is true for it. */
    waiting?: (frame: PhotoFrame) => boolean;
  } = {},
): LivePick {
  const editedElsewhere: string[] = [];
  const onScreen: string[] = [];
  const candidates: PhotoFrame[] = [];
  const present = new Set<string>();
  for (const frame of frames) {
    if (!pending.has(frame.stableKey)) continue;
    present.add(frame.stableKey);
    if (!batchMayEdit(frame, options.hidden)) continue;
    if (frame.exif?.editStatus?.kind === 'edited-elsewhere') { editedElsewhere.push(frame.stableKey); continue; }
    if (options.onScreen?.(frame)) { onScreen.push(frame.stableKey); continue; }
    if (options.waiting?.(frame)) continue;
    candidates.push(frame);
  }
  return { next: prioritizePhotoProcessing(candidates)[0], editedElsewhere, missing: pending.size - present.size, onScreen };
}

/**
 * Whether Auto-pilot may take the next slot from a running import. The time each side kept the processor busy is
 * measured from their own scheduler items. The first check starts without any time banked (otherwise nothing would be
 * edited during an ordinary import); after that a check waits until its share is back under `share`.
 */
export function interleaveAllowed(busy: { importBusyMs: number; autoBusyMs: number; share?: number }): boolean {
  const share = busy.share ?? LIVE_AUTO_SHARE;
  if (!(share > 0) || !Number.isFinite(busy.importBusyMs) || !Number.isFinite(busy.autoBusyMs)) return false;
  if (busy.autoBusyMs <= 0) return true;
  return busy.autoBusyMs <= share * (Math.max(0, busy.importBusyMs) + busy.autoBusyMs);
}

/** The scheduler priority for the next photo, or null to wait for the next import group before asking again. */
export function liveAutoPriority(state: { importing: boolean; importBusyMs: number; autoBusyMs: number; share?: number }): number | null {
  if (!state.importing) return LIVE_AUTO_PRIORITY_AFTER;
  return interleaveAllowed(state) ? LIVE_AUTO_PRIORITY_IMPORTING : null;
}

/**
 * The photo on the canvas, and while the import runs any photo in the selection, are the person's to look at: the live
 * queue never edits them, checked when the next photo is chosen and again just before an edit is written. Once the
 * import has ended only the canvas photo is excluded (it is the open-photo check's), as with the batch after an import.
 */
export function onScreenNow(state: { selectedFrameId: string | null; frames: readonly PhotoFrame[] }, frameId: string, selection: readonly string[] = []): boolean {
  const active = state.selectedFrameId ?? state.frames.find((frame) => frame.removedAt == null)?.id ?? null;
  return frameId === active || selection.includes(frameId);
}

/**
 * The stable keys of one import group that this import adds or brings back: a file whose photo is already live in the
 * project is not added again (appendProjectPhotos), so Auto-pilot's live queue never edits that older photo. `added`
 * holds the keys this import has already added (a later group may repeat one), and is updated.
 */
export function freshImportKeys(incoming: readonly { stableKey: string }[], project: readonly PhotoFrame[] | null, added: Set<string>): string[] {
  const live = new Set(project ? project.filter((frame) => frame.removedAt == null).map((frame) => frame.stableKey) : []);
  const fresh = incoming.map((frame) => frame.stableKey).filter((key) => added.has(key) || !live.has(key));
  for (const key of fresh) added.add(key);
  return fresh;
}
