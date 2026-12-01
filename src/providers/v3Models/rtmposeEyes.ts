/**
 * The animal eyes runner for V3's Zoom to eye (owner decision 1 Dec 2026: RTMPose-m trained on AP-10K; Apache-2.0
 * code and weights, AP-10K annotations CC BY 4.0, amber). Reached only through V3's licence-gated door: every call asks
 * ./gate first (licence, owner switch, the person's choice, device, downloaded with consent), and the model file is read
 * only through the gate's checked read (pinned SHA-256). It runs on the desktop app's own ONNX Runtime where it can
 * (src/providers/nativeSession.ts), else in its own WebAssembly worker. Everything it reads or decides is in
 * src/core/animalPose.ts. Anything else (not usable, no confident eye, a failure) answers so, and Zoom to eye goes to
 * the camera's focus area, then the middle.
 */
import { readV3PackFile, v3PackState } from './gate';
import { RTMPOSE_AP10K } from '../../core/optionalModels';
import { decodeSimcc, eyeFromPose, poseCrop, poseInput, POSE_INPUT, type FracBox, type ModelEye } from '../../core/animalPose';
import { createOffThreadSession, type OffThreadSession } from '../offThreadSession';
import { createModelSession } from '../nativeSession';

const OUTPUTS = ['simcc_x', 'simcc_y'] as const;
let session: Promise<OffThreadSession> | null = null;

/** May V3 run the animal eyes pack now (licence, owner switch, the person's choice, device, downloaded)? Never downloads. */
export async function eyesUsable(): Promise<boolean> {
  return (await v3PackState('eyePoints')).decision.use === 'model';
}

function load(): Promise<OffThreadSession> {
  session ??= (async () => {
    const read = (role: string) => readV3PackFile(RTMPOSE_AP10K.id, role);
    return createModelSession(RTMPOSE_AP10K.id, { model: RTMPOSE_AP10K, graph: 'model' }, read,
      async () => createOffThreadSession(RTMPOSE_AP10K.id, await read('model'), { onLost: () => { session = null; }, outputs: [...OUTPUTS] }),
      { outputs: [...OUTPUTS] });
  })().catch((error) => { session = null; throw error; });
  return session;
}

/** Let the model go (its worker ends). */
export function releaseEyes(): void {
  const held = session;
  session = null;
  void held?.then((s) => s.release()).catch(() => undefined);
}

/** The square crop round the subject drawn at the model's size (parts past the picture's edges are black), RGBA. */
function cropPixels(picture: CanvasImageSource & { width: number; height: number }, crop: { x: number; y: number; side: number }): Uint8ClampedArray {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(POSE_INPUT, POSE_INPUT) : Object.assign(document.createElement('canvas'), { width: POSE_INPUT, height: POSE_INPUT });
  const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) throw new Error('Canvas unavailable');
  context.fillStyle = '#000';
  context.fillRect(0, 0, POSE_INPUT, POSE_INPUT);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  const scale = POSE_INPUT / crop.side;
  context.drawImage(picture, -crop.x * scale, -crop.y * scale, picture.width * scale, picture.height * scale);
  return context.getImageData(0, 0, POSE_INPUT, POSE_INPUT).data;
}

/**
 * The eye inside `region` (fractions of the upright picture), when the pack finds one it is confident of; null when it
 * looked and found none; 'not-usable' when the pack cannot run here (nothing was looked at). Never downloads.
 */
export async function eyeInRegion(picture: CanvasImageSource & { width: number; height: number }, region: FracBox, signal?: AbortSignal): Promise<ModelEye | null | 'not-usable'> {
  if (!(await eyesUsable())) return 'not-usable';
  const crop = poseCrop(region, picture.width, picture.height);
  if (!crop) return null;
  signal?.throwIfAborted?.();
  const model = await load();
  signal?.throwIfAborted?.();
  const out = await model.run({ input: { data: poseInput(cropPixels(picture, crop)), dims: [1, 3, POSE_INPUT, POSE_INPUT] } });
  const x = out.simcc_x, y = out.simcc_y;
  if (!x || !y) throw new Error('The animal eyes model returned an unexpected result.');
  return eyeFromPose(decodeSimcc(x.data, y.data, crop, picture.width, picture.height), region);
}
