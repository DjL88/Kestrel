import { prioritizePhotoProcessing } from './photoProcessingOrder';
import { isRawPreviewFile } from './rawFormats';
import type { PhotoFrame } from './types';
import { isFingerprintPending } from './pendingFingerprint';

/**
 * Developing every RAW in the background, so the library, culling and the editor show InFlight's own develop rather than
 * the camera's embedded JPEG. Pure scheduling; the work itself is in src/providers.
 */

/** Raise when the develop changes, so pictures stored by an older one are made again. */
export const DEVELOP_VERSION = 11; // 2: steady As shot white balance (no hue swings on white birds) and noise-matched colour smoothing; 3: camera-match develop (lens geometry before sharpening, Richardson-Lucy capture sharpening, As shot look with radial shading); 4: RAW matches the camera JPEG (colour noise read on flat blocks, later shoulder under the As shot look, distribution-matched tone curves, grey tint and colourfulness by brightness, local contrast); 5: luminance noise reduction matched to the camera JPEG, colours outside sRGB compressed instead of cut, colour mix fitted with every colour counting; 6: high-ISO colour blotches removed (colour noise read at every scale), strong edges restored less and fine texture more; 7: capture sharpening limited smoothly (no "painted" texture), Z5 II capture blur 0.6 px. 8: a camera-cropped frame (DX on full frame) lens-corrected for its own size. 9: smooth roll-off when some RAW channels clip. 10: fade the local colour estimate out in broadly clipped highlights. 11: natural texture (no extra texture push on Nikon Z bodies, luminance noise reduction at half strength under the As shot look). Matches kestrel-raw LOOK_VERSION 12.
/** The kestrel-raw develop (`scene_develop::LOOK_VERSION`) that `DEVELOP_VERSION` stands for. The web build must run
 * exactly this one: src/providers/wasiShim.test.ts checks the committed WebAssembly reports it (`kr_look_version`). */
export const DEVELOP_LOOK_VERSION = 12;

/**
 * The RAW photos still to develop, in the order to do them: the one on screen first, then starred and kept photos, then
 * the rest sampled across the shoot (as the cull scan does), camera rejects last. Each original once, removed photos never,
 * and photos still being checked (Quick add) not yet.
 */
export function developQueue(
  frames: readonly PhotoFrame[], isDone: (frame: PhotoFrame) => boolean, onScreen?: string | null,
): PhotoFrame[] {
  const seen = new Set<string>();
  const wanted = frames.filter((frame) => {
    if (frame.removedAt != null || !isRawPreviewFile(frame.filename) || seen.has(frame.stableKey) || isDone(frame)) return false;
    // Quick add: a RAW whose whole fingerprint is still being checked waits. The desktop app develops from the file's path
    // only with a proven fingerprint; without one the RAW would be read whole across to the page and developed there,
    // the slow path. It joins the queue once the check has finished.
    if (isFingerprintPending(frame)) return false;
    seen.add(frame.stableKey);
    return true;
  });
  const ordered = prioritizePhotoProcessing(wanted);
  const first = onScreen ? ordered.findIndex((frame) => frame.id === onScreen || frame.stableKey === onScreen) : -1;
  return first > 0 ? [ordered[first], ...ordered.slice(0, first), ...ordered.slice(first + 1)] : ordered;
}

