/**
 * Pipeline stages the service offers beyond whole Jobs (the hybrid pipeline: src/core/processingTarget.ts `routeStage`).
 *
 * Only `develop-half` is here: the half-size 16-bit develop behind edit previews, made by the web app's own WebAssembly
 * so the bytes match the device's exactly. `measure` and `cull` are not offered on purpose: they measure a ≤512 px
 * preview with classical maths in tens of milliseconds on the device, less than sending even that preview would take.
 * `develop-full` and `export` are the Job kinds (`/v1/process`, `/v1/jobs`); `analyse` is the models (analyse*.ts).
 */
import { PROCESSING_PROTOCOL } from '../../../src/core/processingTarget';
import type { HalfPicture } from './develop';

export const STAGE_HEADER = 'x-inflight-stage';

/** The facts the app checks before it believes a half-size picture: its size must match the picture's own header. */
export function halfAnswerHeaders(half: HalfPicture): Record<string, string> {
  const view = new DataView(half.picture.buffer, half.picture.byteOffset, Math.min(8, half.picture.byteLength));
  const width = half.picture.byteLength >= 8 ? view.getUint32(0, true) : 0;
  const height = half.picture.byteLength >= 8 ? view.getUint32(4, true) : 0;
  return { [STAGE_HEADER]: JSON.stringify({ protocol: PROCESSING_PROTOCOL, stage: 'develop-half', width, height, fullSize: half.fullSize, keptCopy: false }) };
}
