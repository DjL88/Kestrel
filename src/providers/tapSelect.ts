import { unionSamMasks } from '../core/efficientSam';
import type { OptionalModelStatus } from './optionalModels';
import {
  KEPT_ENCODINGS, downloadSam2, encodePhoto, isPhotoEncoded, removeSam2, sam2Status, segmentBoxes, selectSubjects,
} from './sam2Mask';

/**
 * Tap to select, answered by SAM 2.1 hiera-tiny (Apache-2.0 code and weights; owner decision 30 Nov 2026), an optional
 * download (src/core/optionalModels.ts SAM2_1_TINY). It replaced EfficientSAM-Ti, whose licence verdict is red, behind
 * the same interface: `encodePhoto` reads a photo once (the slow step), `selectSubjects` answers every tap from that
 * reading, `segmentBoxes` answers culling's boxes. Without the pack nothing here runs, and the manual brush, Select
 * similar area and the classical subject mask stay as they are. The model runs in background workers
 * (src/providers/sam2Mask.ts); the reading is never done on the page's own thread.
 */
export const tapSelectStatus = (): Promise<OptionalModelStatus> => sam2Status();
export const downloadTapSelect = (onProgress: (fraction: number) => void, signal?: AbortSignal) => downloadSam2(onProgress, signal);
export const removeTapSelect = (): Promise<void> => removeSam2();

export { KEPT_ENCODINGS, encodePhoto, isPhotoEncoded, segmentBoxes, selectSubjects, unionSamMasks };
