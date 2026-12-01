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

/**
 * What is on screen when zoomed past what the review picture holds: full detail, or the review picture enlarged (said,
 * so "From the sensor" is never read as sensor detail on screen). Null at sizes the review picture covers.
 */
export function screenWords(input: { zoomedPast: boolean; covered: boolean; reviewEdge: number }): string | null {
  if (!input.zoomedPast) return null;
  if (input.covered) return T.screenFullDetail;
  return say('screenEnlarged', { edge: Math.round(input.reviewEdge) });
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
 * The word for the picture on screen, with full detail taken into account: "Refining detail" from the moment the view is
 * zoomed past what the review picture holds (`refining`: tiles are needed and not every visible one is drawn yet), with
 * what full detail is doing when the engine has said; a failure in its own words; else the render word. Before shows
 * the before picture, so it is the render word. Never "Exact" over an enlarged working copy.
 */
export function pictureWord(input: {
  render: { word: string; state: 'preview' | 'refining' | 'exact' };
  detail: { word: string; state: DetailWordState } | null;
  refining: boolean;
  before: boolean;
}): { word: string; state: 'preview' | 'refining' | 'exact' | 'failed' } {
  const { render, detail, refining, before } = input;
  if (before) return render;
  if (detail?.state === 'failed') return { word: detail.word, state: 'failed' };
  if (refining) return { word: detail ? `${T.renderRefining} · ${detail.word}` : T.renderRefining, state: 'refining' };
  return detail ? { word: detail.word, state: 'refining' } : render;
}

/**
 * Is detail being refined? From the moment the view is zoomed past what the review picture holds (`zoomedPast`) while
 * tiles can be made (`possible`), through the wait for the edit they need (`detail` false), until every tile asked for
 * has been drawn (`settled`). Never once nothing more is coming: a view too wide to keep every tile settles too, and the
 * screen words say the rest is the review picture, enlarged. Before shows the before picture.
 */
export function isRefining(input: { zoomedPast: boolean; before: boolean; possible: boolean; detail: boolean; settled: boolean }): boolean {
  const { zoomedPast, before, possible, detail, settled } = input;
  return zoomedPast && !before && possible && !(detail && settled);
}

/**
 * Can exact detail tiles be made for this photo (engine.detailTiles)? Not for an unreadable or unsupported photo, an
 * edit that failed, or full detail that failed for it (said under the photo, with Try again). An edit still on its way
 * can: its tiles are asked for once it lands.
 */
export function detailPossible(photo: Pick<V3Photo, 'id' | 'stage' | 'kind' | 'edit'>, progress: V3DetailProgress | null | undefined): boolean {
  if (photo.stage === 'unreadable' || photo.kind === 'unsupported') return false;
  if (photo.edit.status === 'failed') return false;
  return !(progress && progress.id === photo.id && progress.step === 'failed');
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
