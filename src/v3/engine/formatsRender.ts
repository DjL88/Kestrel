/**
 * Makes every chosen format of one photo from its single edited full-size picture (one develop and one edit per photo,
 * however many formats). Runs in the edit worker; the encoder is handed in so this stays testable without a canvas.
 *
 * Each file, in order: cut its part of the picture (formats.ts decides it), make it smaller in light rather than on
 * the encoded values (a catchlight or bright spray keeps its brightness), sharpen it for a screen when it was made
 * much smaller, never making a new clipped value, then encode it. The edited picture itself is never changed, so a
 * full-size file is exactly the edit, as before.
 */
import { cropRgb16 } from '../../core/compose16';
import type { Rgb16Image } from '../../core/master16';
import { SCREEN_SHARPEN, sharpenForScreen } from '../../core/outputSharpen';
import { downscaleRgb16InLight } from '../../core/rgb16Output';
import type { V3FormatId } from '../contract';
import { planFormats, type V3Hold, type V3OutputPlan } from './formats';
import type { ExportedOutput } from './protocol';

export type EncodeOutput = (picture: Rgb16Image) => Promise<Blob>;

/** One planned file as a 16-bit picture. Never changes `picture`; returns it as it is only for an untouched whole. */
export function outputPicture(picture: Rgb16Image, plan: V3OutputPlan): Rgb16Image {
  const { rect } = plan;
  const whole = rect.x === 0 && rect.y === 0 && rect.width === picture.width && rect.height === picture.height;
  let out = whole ? picture : cropRgb16(picture, rect);
  if (plan.width !== out.width || plan.height !== out.height) out = downscaleRgb16InLight(out, plan.width, plan.height);
  if (plan.sharpen) {
    if (out === picture) out = { ...picture, data: picture.data.slice() };
    sharpenForScreen(out.data, out.width, out.height, 3, 65535, SCREEN_SHARPEN);
  }
  return out;
}

export async function renderFormats(
  picture: Rgb16Image, formats: readonly V3FormatId[], hold: V3Hold, encode: EncodeOutput, onFile?: (done: number, total: number) => void,
): Promise<ExportedOutput[]> {
  const plans = planFormats(formats, picture.width, picture.height, hold);
  if (plans.length === 0) throw new Error('msgExportFailed');
  const files: ExportedOutput[] = [];
  for (const plan of plans) {
    const out = outputPicture(picture, plan);
    const file = await encode(out);
    files.push({ format: plan.format, file, width: out.width, height: out.height, fit: plan.fit });
    onFile?.(files.length, plans.length);
  }
  return files;
}
