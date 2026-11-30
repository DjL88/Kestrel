/** Words and icons for a pick's edit status and for the picture on screen (always a word with the icon, never colour alone). */
import type { V3EditState, V3EditStatus, V3Photo } from '../contract';
import type { IconName } from './Icons';
import { T } from './text';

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
