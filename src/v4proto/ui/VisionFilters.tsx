/**
 * The colour-vision view: SVG filters with the Machado (2009) matrices from src/core/colourVision.ts, applied in linear
 * RGB to every photo when the Colour vision switch is on (v4.css). The interface itself is not filtered, so words and
 * controls stay readable.
 */
import { svgMatrixValues } from '../../core/colourVision';

export function VisionFilters() {
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute' }}>
      <filter id="v4-vision-red-green" colorInterpolationFilters="linearRGB">
        <feColorMatrix type="matrix" values={svgMatrixValues('red-green')} />
      </filter>
      <filter id="v4-vision-blue-yellow" colorInterpolationFilters="linearRGB">
        <feColorMatrix type="matrix" values={svgMatrixValues('blue-yellow')} />
      </filter>
    </svg>
  );
}
