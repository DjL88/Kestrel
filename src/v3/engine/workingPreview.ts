import type { Rgb16Image } from '../../core/master16';
import { downscaleRgb16InLight } from '../../core/rgb16Output';
import { workingEdgeFor, type PixelSize } from './rawSource';

/** A display-sized RGB16 working copy. Average light, as exports do, so fine highlights do not darken on resize. */
export function workingPreview(image: Rgb16Image, full: PixelSize, screen: PixelSize | null | undefined): Rgb16Image {
  const edge = workingEdgeFor(full, screen);
  const scale = Math.min(1, edge / Math.max(image.width, image.height));
  return downscaleRgb16InLight(image, Math.max(1, Math.floor(image.width * scale)), Math.max(1, Math.floor(image.height * scale)));
}
