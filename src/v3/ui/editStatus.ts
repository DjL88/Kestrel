/** Words and icons for a pick's edit status and for the picture on screen (always a word with the icon, never colour alone). */
import type { V3DetailProgress, V3EditState, V3EditStatus, V3Photo } from '../contract';
import type { IconName } from './Icons';
import { T, say } from './text';

export type DetailWordState = 'waiting' | 'developing' | 'staging' | 'failed';

/**
 * Full detail for 100%, in words, never a frozen 0% (owner, 30 Nov: "Refining detail · 0%" for minutes): what it waits
 * for, or how long it has been developing or preparing, or that it failed and the review picture is shown instead.
 */
export function detailWords(progress: V3DetailProgress | null | undefined, nowMs: number): { word: string; state: DetailWordState } | null {
  if (!progress) return null;
  const seconds = Math.max(0, Math.round((nowMs - (progress.startedAt ?? nowMs)) / 1000));
  switch (progress.step) {
    case 'failed':
      return { word: progress.message === 'msgDetailTimedOut' ? T.detailTimedOut : T.detailFailed, state: 'failed' };
    case 'waiting':
      return {
        word: progress.waitingFor === 'edit' ? T.detailWaitingEdit : progress.waitingFor === 'export' ? T.detailWaitingExport : T.detailWaiting,
        state: 'waiting',
      };
    case 'developing': return { word: say('detailDeveloping', { seconds }), state: 'developing' };
    case 'staging': return { word: say('detailStaging', { seconds }), state: 'staging' };
    default: return { word: say('renderDetail', { percent: Math.round((progress.progress ?? 0) * 100) }), state: 'developing' };
  }
}

/** How many times larger, said plainly: "1.5", "2", never "2.0". */
export function timesWord(times: number): string {
  const rounded = Math.round(times * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Below this, a picture pixel is taken as one screen pixel (rounding of the zoom and the window). */
const SAME_SIZE = 1.05;

/**
 * What is on screen when zoomed past what the review picture holds (owner, 30 Nov and 1 Dec: "it says full detail but it
 * still doesn't look it"). Says where the pixels came from (the sensor, the file, or the camera's preview), and how much
 * they are enlarged on this screen: the review picture by `shownTimes` (screen pixels per review-picture pixel), full
 * detail by `pixelTimes` (screen pixels per original pixel: 100% on a 150% screen is ×1.5). Null at sizes the review
 * picture covers.
 */
export function screenWords(input: {
  zoomedPast: boolean; covered: boolean; reviewEdge: number;
  /** Where the review picture came from: a RAW's sensor, a picture file, or (RAW only) the camera's embedded preview. */
  source?: 'sensor' | 'file' | 'preview';
  shownTimes?: number; pixelTimes?: number;
}): string | null {
  if (!input.zoomedPast) return null;
  const source = input.source ?? 'file';
  if (input.covered) {
    // Full detail for a RAW is always developed from the sensor (engine openDetail), whatever the review picture was.
    const sensor = source !== 'file';
    const times = input.pixelTimes ?? 1;
    if (Number.isFinite(times) && times > SAME_SIZE) return say(sensor ? 'screenSensorDetailScaled' : 'screenFullDetailScaled', { times: timesWord(times) });
    return sensor ? T.screenSensorDetail : T.screenFullDetail;
  }
  const edge = Math.round(input.reviewEdge);
  const shown = input.shownTimes;
  const times = shown !== undefined && Number.isFinite(shown) && shown > 0 ? timesWord(shown) : '?';
  return say(source === 'preview' ? 'screenPreviewEnlarged' : 'screenEnlarged', { edge, times });
}

export function statusWord(status: V3EditStatus): { word: string; icon: IconName } {
  switch (status) {
    case 'queued': return { word: T.statusQueued, icon: 'waiting' };
    case 'developing': return { word: T.statusDeveloping, icon: 'sensor' };
    case 'editing': return { word: T.statusEditing, icon: 'waiting' };
    case 'ready': return { word: T.statusReady, icon: 'tick' };
    case 'left-as-shot': return { word: T.statusLeftAsShot, icon: 'eye' };
    case 'failed': return { word: T.statusFailed, icon: 'warning' };
    default: return { word: T.statusNone, icon: 'waiting' };
  }
}

export const isWorking = (status: V3EditStatus) => status === 'queued' || status === 'developing' || status === 'editing';

/**
 * A pick's status on the picks grid and filmstrip (spec: Ready, Editing, Waiting, Needs a look, Could not edit).
 * "Needs a look": Auto left it as shot, or its subject was not found with any confidence.
 */
export function pickStatus(photo: V3Photo): { word: string; icon: IconName; kind: 'ready' | 'editing' | 'waiting' | 'look' | 'failed' } {
  const { status, auto } = photo.edit;
  if (status === 'failed') return { word: T.statusFailed, icon: 'warning', kind: 'failed' };
  if (status === 'developing' || status === 'editing') return { word: T.statusEditing, icon: 'waiting', kind: 'editing' };
  if (status === 'none' || status === 'queued') return { word: T.statusQueued, icon: 'waiting', kind: 'waiting' };
  if (status === 'left-as-shot' || (auto?.subject?.confidence === 'low')) return { word: T.statusNeedsLook, icon: 'review', kind: 'look' };
  return { word: T.statusReady, icon: 'tick', kind: 'ready' };
}

/**
 * What the picture on screen is, in words: "Preview" until the exact picture lands, then "Exact"; "Refining detail"
 * while 100% tiles are being made. Never claims Exact for a draft.
 */
export function renderWord(edit: Pick<V3EditState, 'renderState' | 'status'>, drafting: boolean): { word: string; state: 'preview' | 'refining' | 'exact' } {
  if (drafting) return { word: T.renderPreview, state: 'preview' };
  const state = edit.renderState ?? 'exact';
  if (state === 'refining') return { word: T.renderRefining, state };
  if (state === 'preview') return { word: T.renderPreview, state };
  return { word: T.renderExact, state };
}

/**
 * What the background pipeline has ready for a pick or a best photo, as a badge word (tiles and Edit): "Finding subject"
 * while its subject or outline is being found, "Developing" while its develop or automatic edit is being made, "Ready to
 * edit" once Edit will open at once. Other photos, and photos the pipeline has not taken yet, show nothing.
 */
export function readinessBadge(photo: Pick<V3Photo, 'ready' | 'picked' | 'tier'>): { word: string; icon: IconName; kind: 'finding' | 'developing' | 'ready' } | null {
  const ready = photo.ready;
  if (!ready || !(photo.picked || photo.tier === 'best')) return null;
  const pending = (state: string) => state === 'waiting' || state === 'running';
  if (pending(ready.subject) || pending(ready.mask)) return { word: T.readyFinding, icon: 'waiting', kind: 'finding' };
  if (pending(ready.develop) || pending(ready.edit)) return { word: T.readyDeveloping, icon: 'sensor', kind: 'developing' };
  return ready.readyToEdit ? { word: T.readyToEdit, icon: 'tick', kind: 'ready' } : null;
}

/**
 * What the row under the photo says when the picture on screen is not full detail (owner, 2 Dec: "Full detail t…" was
 * all he could read, and a soft 100% looked like a bad photo). Short words that always fit, said ahead of everything
 * else in the row, and the full explanation (what failed, what is on screen) as the tooltip. Null when the screen shows
 * full detail, or the picture is not zoomed past what the review picture holds.
 */
export function detailAlert(progress: V3DetailProgress | null | undefined, nowMs: number, screen: string | null, enlarged: boolean):
  { short: string; long: string; failed: boolean } | null {
  const said = detailWords(progress, nowMs);
  const joined = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ');
  if (said?.state === 'failed') return { short: T.detailNotFull, long: joined(said.word, screen), failed: true };
  if (said?.state === 'waiting') return { short: T.detailShortWaiting, long: joined(said.word, screen), failed: false };
  if (said) {
    const seconds = Math.max(0, Math.round((nowMs - (progress?.startedAt ?? nowMs)) / 1000));
    return { short: say('detailShortMaking', { seconds }), long: joined(said.word, screen), failed: false };
  }
  return enlarged ? { short: T.detailNotFullYet, long: screen ?? T.detailNotFullYet, failed: false } : null;
}
