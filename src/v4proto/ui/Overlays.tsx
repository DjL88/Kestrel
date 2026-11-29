/**
 * On-photo overlays, one at a time, off until asked: clipping, sharpest areas, thirds grid and colour overlap. Each is
 * drawn with patterns and outlines (never colour alone) and has a one-line legend in words under the photo.
 */
import { useEffect, useRef } from 'react';
import type { ColourConfusion } from '../../core/colourVision';
import type { Measured } from './useLook';

export type OverlayKind = 'none' | 'clipping' | 'focus' | 'thirds' | 'colour';

export const OVERLAYS: readonly { kind: OverlayKind; label: string }[] = [
  { kind: 'none', label: 'None' },
  { kind: 'clipping', label: 'Clipping' },
  { kind: 'focus', label: 'Sharpest areas' },
  { kind: 'thirds', label: 'Thirds' },
  { kind: 'colour', label: 'Colour overlap' },
];

/** Scale of the overlay canvas relative to the measured copy, so stripes stay fine. */
const SCALE = 3;

function stripes(g: CanvasRenderingContext2D, direction: 1 | -1, spacing: number): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = spacing; tile.height = spacing;
  const t = tile.getContext('2d');
  if (!t) return null;
  const line = (color: string, width: number) => {
    t.strokeStyle = color; t.lineWidth = width; t.beginPath();
    if (direction === 1) { t.moveTo(0, spacing); t.lineTo(spacing, 0); t.moveTo(-spacing / 2, spacing / 2); t.lineTo(spacing / 2, -spacing / 2); t.moveTo(spacing / 2, spacing * 1.5); t.lineTo(spacing * 1.5, spacing / 2); }
    else { t.moveTo(0, 0); t.lineTo(spacing, spacing); t.moveTo(-spacing / 2, spacing / 2); t.lineTo(spacing / 2, spacing * 1.5); t.moveTo(spacing / 2, -spacing / 2); t.lineTo(spacing * 1.5, spacing / 2); }
    t.stroke();
  };
  line('rgba(0,0,0,0.85)', 3);
  line('rgba(255,255,255,0.95)', 1.4);
  return g.createPattern(tile, 'repeat');
}

function maskLayer(width: number, height: number, test: (i: number) => boolean): HTMLCanvasElement {
  const layer = document.createElement('canvas');
  layer.width = width; layer.height = height;
  const g = layer.getContext('2d')!;
  const image = g.createImageData(width, height);
  for (let i = 0; i < width * height; i += 1) if (test(i)) image.data[i * 4 + 3] = 255;
  g.putImageData(image, 0, 0);
  return layer;
}

function paintPattern(g: CanvasRenderingContext2D, mask: HTMLCanvasElement, pattern: CanvasPattern | null) {
  if (!pattern) return;
  const { width, height } = g.canvas;
  const layer = document.createElement('canvas');
  layer.width = width; layer.height = height;
  const l = layer.getContext('2d')!;
  l.imageSmoothingEnabled = false;
  l.drawImage(mask, 0, 0, width, height);
  l.globalCompositeOperation = 'source-in';
  l.fillStyle = pattern;
  l.fillRect(0, 0, width, height);
  g.drawImage(layer, 0, 0);
}

export function OverlayCanvas({ kind, measured, confusion }: { kind: OverlayKind; measured: Measured | null; confusion: ColourConfusion | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !measured) return;
    const { look, families } = measured;
    const width = look.width * SCALE, height = look.height * SCALE;
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!;
    g.clearRect(0, 0, width, height);
    if (kind === 'clipping') {
      paintPattern(g, maskLayer(look.width, look.height, (i) => look.clipMap[i] === 1), stripes(g, 1, 8));
      paintPattern(g, maskLayer(look.width, look.height, (i) => look.clipMap[i] === 2), stripes(g, -1, 8));
    } else if (kind === 'focus') {
      const bw = width / look.blocksX, bh = height / look.blocksY;
      g.setLineDash([6, 4]);
      for (let by = 0; by < look.blocksY; by += 1) for (let bx = 0; bx < look.blocksX; bx += 1) {
        if (look.sharpness[by * look.blocksX + bx] < 0.55) continue;
        g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.strokeRect(bx * bw + 2, by * bh + 2, bw - 4, bh - 4);
        g.lineWidth = 1.5; g.strokeStyle = 'rgba(255,255,255,0.95)'; g.strokeRect(bx * bw + 2, by * bh + 2, bw - 4, bh - 4);
      }
    } else if (kind === 'thirds') {
      const lines: [number, number, number, number][] = [
        [width / 3, 0, width / 3, height], [(2 * width) / 3, 0, (2 * width) / 3, height],
        [0, height / 3, width, height / 3], [0, (2 * height) / 3, width, (2 * height) / 3],
      ];
      for (const [stroke, w] of [['rgba(0,0,0,0.6)', 3], ['rgba(255,255,255,0.9)', 1.2]] as const) {
        g.strokeStyle = stroke; g.lineWidth = w; g.beginPath();
        for (const [x1, y1, x2, y2] of lines) { g.moveTo(x1, y1); g.lineTo(x2, y2); }
        g.stroke();
      }
      const centre = look.subjectCentre;
      if (centre) {
        g.lineWidth = 2; g.strokeStyle = '#fff'; g.beginPath();
        g.arc(centre.x * width, centre.y * height, 14, 0, Math.PI * 2); g.stroke();
      }
    } else if (kind === 'colour' && confusion) {
      paintPattern(g, maskLayer(look.width, look.height, (i) => families[i] === confusion.first.family), stripes(g, 1, 10));
      paintPattern(g, maskLayer(look.width, look.height, (i) => families[i] === confusion.second.family), stripes(g, -1, 10));
    }
  }, [kind, measured, confusion]);
  if (kind === 'none') return null;
  return <canvas ref={ref} className="v4-overlay" aria-hidden="true" data-testid="v4-overlay" />;
}

const WORDS: Record<string, string> = {
  red: 'red', orange: 'orange', brown: 'brown', yellow: 'yellow', lime: 'yellow-green', green: 'green', teal: 'teal',
  blue: 'blue', purple: 'purple', pink: 'pink',
};

/** The legend for the overlay in words, with the measured numbers. */
export function overlayLegend(kind: OverlayKind, measured: Measured | null, confusion: ColourConfusion | null, visionOn: boolean): string | null {
  if (kind === 'none') return null;
  if (!measured) return 'Measuring the picture.';
  const pct = (v: number) => (v > 0 && v < 0.01 ? 'under 1%' : `${Math.round(v * 100)}%`);
  const { look } = measured;
  switch (kind) {
    case 'clipping':
      return `Stripes leaning right (/): pure white, no detail (${pct(look.clippedHighlights)}). Stripes leaning left (\\): pure black (${pct(look.clippedShadows)}).`;
    case 'focus':
      return 'Dashed squares: the sharpest areas of the picture. Measured from the picture, not the camera.';
    case 'thirds':
      return look.subjectCentre ? 'Thirds grid. The circle marks the centre of the subject that was found.' : 'Thirds grid. No subject was found, so none is marked.';
    case 'colour':
      if (!visionOn) return 'Turn Colour vision on (top right) to see which colours may look alike.';
      if (!confusion) return 'No large areas of colour that are likely to look alike with this colour vision.';
      return `Stripes (/): ${WORDS[confusion.first.family] ?? confusion.first.family}. Stripes (\\): ${WORDS[confusion.second.family] ?? confusion.second.family}. These may look alike with this colour vision.`;
  }
}
