import { countOriginalKeepers, isCullOriginal, limitAutoKeepers, type CullSuggestion } from '../../core/autoCull';
import { applyAutoCullDecisions, applyCullConfidence } from '../../core/cullingEngine';
import type { CullingState, PhotoFrame } from '../../core/types';
import { v2Text } from '../../i18n/areas/v2';
import type { PictureSource } from '../../core/pictureSource';
import { isRawPreviewFile } from '../../core/rawFormats';
import { isFingerprintPending } from '../../core/pendingFingerprint';

/** Check the live catalogue and keeper budget again after background analysis. */
export function commitAutoCull(
  state: CullingState, examined: readonly PhotoFrame[], results: readonly CullSuggestion[],
): CullingState {
  // Never attach a scan result to an ambiguous identity (including duplicates
  // in the captured snapshot, not just the live catalogue).
  const uniqueFrames = (frames: readonly PhotoFrame[]) => {
    const index = new Map<string, PhotoFrame>();
    const ambiguous = new Set<string>();
    for (const frame of frames) {
      if (index.has(frame.id)) ambiguous.add(frame.id);
      index.set(frame.id, frame);
    }
    for (const id of ambiguous) index.delete(id);
    return index;
  };
  const sources = uniqueFrames(examined);
  const current = uniqueFrames(state.frames);
  const eligible = results.filter(({ frameId }) => {
    const before = sources.get(frameId), after = current.get(frameId);
    // An original still being checked (Quick add) is not proven: undefined === undefined must not pass as a match.
    return after && before && !isFingerprintPending(before) && !isFingerprintPending(after) && isCullOriginal(after) && after.decision === 'unreviewed' && before.stableKey === after.stableKey &&
      before.originalSha256 === after.originalSha256;
  });
  const keepers = countOriginalKeepers(state.frames);
  const final = limitAutoKeepers(eligible, state.frames, state.keeperTarget - keepers);
  const scored = applyCullConfidence(state, final);
  return applyAutoCullDecisions(scored, final
    .filter((result) => result.decision === 'keep' && result.confidence === 'high')
    .map((result) => ({ frameId: result.frameId, decision: 'keep' })));
}

/** The notice after a pass, in the person's language. Says plainly when RAWs were judged from the camera's own preview, not a sensor development. */
export function autoCullSummary(checked: number, rawFromCameraPreview: number, heldByGuardian = 0): string {
  const words = v2Text.autoCullSummary;
  return [words.checked(checked), ...(rawFromCameraPreview > 0 ? [words.rawFromCameraPreview(rawFromCameraPreview)] : []),
    ...(heldByGuardian > 0 ? [words.heldByGuardian(heldByGuardian)] : []), words.undo].join(' ');
}

/**
 * How many RAWs Auto-cull actually judged (not 'unavailable') from anything other than a picture developed from their
 * sensor data. `sources` holds what the preview provider recorded for the picture each photo was judged from
 * (core/pictureSource.ts); a photo with no record (for example an observation cached at import) counts as the camera's
 * preview, so the caveat is never left out.
 */
export function rawsJudgedFromCameraPreview(frames: readonly Pick<PhotoFrame, 'id' | 'filename'>[], results: readonly CullSuggestion[],
  sources: ReadonlyMap<string, PictureSource | undefined>): number {
  const judged = new Set(results.filter((result) => result.reason !== 'unavailable').map((result) => result.frameId));
  return frames.filter((frame) => judged.has(frame.id) && isRawPreviewFile(frame.filename)
    && sources.get(frame.id) !== 'raw-full' && sources.get(frame.id) !== 'raw-review').length;
}

/** Auto pick & Analyse is offered for an import, or a project, of more than this many photos. */
export const AUTO_PICK_MIN_IMPORT = 20;

export type AfterImportCull = 'run' | 'offer' | 'switched-off' | 'none';
/**
 * What happens to Auto-cull once photos have been added. Auto-pilot starts it on this device; Co-pilot offers it in
 * plain words; Solo stays quiet. When a flag has switched culling off, Auto-pilot and Co-pilot say so rather than
 * silently doing nothing. A stopped or empty import starts nothing; a partly failed one still sorts what arrived.
 * Only an import of more than AUTO_PICK_MIN_IMPORT photos is offered or sorted: a handful is quicker to pick by eye
 * (owner, 26 Nov 2026). A live shoot still sorts each frame as it lands, because there every import is one frame.
 * Auto-cull itself never rejects: it flags confident keepers and leaves the rest for review.
 */
export function cullAfterImport(mode: 'solo' | 'copilot' | 'autopilot', canCull: boolean, added: number, outcome: string, live = false): AfterImportCull {
  if (mode === 'solo' || added <= 0 || outcome === 'cancelled') return 'none';
  if (!live && added <= AUTO_PICK_MIN_IMPORT) return 'none';
  if (!canCull) return 'switched-off';
  return mode === 'autopilot' ? 'run' : 'offer';
}
