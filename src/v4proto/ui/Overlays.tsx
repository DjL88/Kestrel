/**
 * On-photo overlays, one at a time, off until asked: clipping, sharpest areas, thirds and colour overlap. Drawn with
 * stripes and outlines (never colour alone), each with a one-line legend in words and its numbers.
 */
import { useEffect, useRef } from 'react';
import type { ColourConfusion } from '../advice/colourVision';
import type { ColourName } from '../develop/colour';
import type { PhotoLook } from '../advice/look';

export type OverlayKind = 'none' | 'clipping' | 'focus' | 'thirds' | 'colour';
export const OVERLAYS: readonly { kind: OverlayKind; label: string }[] = [
  { kind: 'none', label: 'None' }, { kind: 'clipping', label: 'Clipping' }, { kind: 'focus', label: 'Sharpest areas' },
  { kind: 'thirds', label: 'Thirds' }, { kind: 'colour', label: 'Colour overlap' },
];

const SCALE = 3;

function stripes(g: CanvasRenderingContext2D, direction: 1 | -1, spacing: number): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = spacing; tile.height = spacing;
  const t = tile.getContext('2d');
  if (!t) return null;
  const draw = (colour: string, width: number) => {
    t.strokeStyle = colour; t.lineWidth = width; t.beginPath();
    for (const o of [-spacing, 0, spacing]) {
      if (direction === 1) { t.moveTo(o, spacing); t.lineTo(o + spacing, 0); } else { t.moveTo(o, 0); t.lineTo(o + spacing, spacing); }
    }
    t.stroke();
  };
  draw('rgba(0,0,0,0.85)', 3); draw('rgba(255,255,255,0.95)', 1.4);
  return g.createPattern(tile, 'repeat');
}

function paintWhere(g: CanvasRenderingContext2D, w: number, h: number, test: (i: number) => boolean, pattern: CanvasPattern | null) {
  if (!pattern) return;
  const mask = document.createElement('canvas');
  mask.width = w; mask.height = h;
  const m = mask.getContext('2d')!;
  const img = m.createImageData(w, h);
  for (let i = 0; i < w * h; i += 1) if (test(i)) img.data[i * 4 + 3] = 255;
  m.putImageData(img, 0, 0);
  const layer = document.createElement('canvas');
  layer.width = g.canvas.width; layer.height = g.canvas.height;
  const l = layer.getContext('2d')!;
  l.imageSmoothingEnabled = false;
  l.drawImage(mask, 0, 0, layer.width, layer.height);
  l.globalCompositeOperation = 'source-in';
  l.fillStyle = pattern;
  l.fillRect(0, 0, layer.width, layer.height);
  g.drawImage(layer, 0, 0);
}

export function OverlayCanvas({ kind, look, families, confusion }: { kind: OverlayKind; look: PhotoLook | null; families: (ColourName | null)[] | null; confusion: ColourConfusion | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !look) return;
    const W = look.width * SCALE, H = look.height * SCALE;
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext('2d')!;
    g.clearRect(0, 0, W, H);
    if (kind === 'clipping') {
      paintWhere(g, look.width, look.height, (i) => look.clipMap[i] === 1, stripes(g, 1, 8));
      paintWhere(g, look.width, look.height, (i) => look.clipMap[i] === 2, stripes(g, -1, 8));
    } else if (kind === 'focus') {
      const bw = W / look.blocksX, bh = H / look.blocksY;
      g.setLineDash([6, 4]);
      for (let y = 0; y < look.blocksY; y += 1) for (let x = 0; x < look.blocksX; x += 1) {
        if (look.sharpness[y * look.blocksX + x] < 0.55) continue;
        g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.strokeRect(x * bw + 2, y * bh + 2, bw - 4, bh - 4);
        g.lineWidth = 1.5; g.strokeStyle = 'rgba(255,255,255,0.95)'; g.strokeRect(x * bw + 2, y * bh + 2, bw - 4, bh - 4);
      }
    } else if (kind === 'thirds') {
      for (const [colour, width] of [['rgba(0,0,0,0.6)', 3], ['rgba(255,255,255,0.9)', 1.2]] as const) {
        g.strokeStyle = colour; g.lineWidth = width; g.beginPath();
        for (const f of [1 / 3, 2 / 3]) { g.moveTo(W * f, 0); g.lineTo(W * f, H); g.moveTo(0, H * f); g.lineTo(W, H * f); }
        g.stroke();
      }
      if (look.subjectCentre) {
        g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.beginPath();
        g.arc(look.subjectCentre.x * W, look.subjectCentre.y * H, 16, 0, Math.PI * 2); g.stroke();
      }
    } else if (kind === 'colour' && confusion && families) {
      paintWhere(g, look.width, look.height, (i) => families[i] === confusion.first.family, stripes(g, 1, 10));
      paintWhere(g, look.width, look.height, (i) => families[i] === confusion.second.family, stripes(g, -1, 10));
    }
  }, [kind, look, families, confusion]);
  if (kind === 'none') return null;
  return <canvas ref={ref} className="v4-overlay" aria-hidden="true" data-testid="v4-overlay" />;
}

export function overlayLegend(kind: OverlayKind, look: PhotoLook | null, confusion: ColourConfusion | null, visionOn: boolean): string | null {
  if (kind === 'none') return null;
  if (!look) return 'Measuring the picture.';
  const pct = (v: number) => (v > 0 && v < 0.01 ? 'under 1%' : `${Math.round(v * 100)}%`);
  switch (kind) {
    case 'clipping': return `Stripes leaning right (/): pure white, no detail (${pct(look.clippedHighlights)}). Stripes leaning left (\\): pure black (${pct(look.clippedShadows)}).`;
    case 'focus': return 'Dashed squares: the sharpest areas of the picture, measured from the picture itself.';
    case 'thirds': return look.subjectCentre ? 'Thirds grid. The circle marks the centre of the subject that was found.' : 'Thirds grid. No subject was found, so none is marked.';
    case 'colour':
      if (!visionOn) return 'Choose a Colour vision setting (top right) to see which colours may look alike.';
      if (!confusion) return 'No large areas of colour are likely to look alike with this colour vision.';
      return `Stripes (/): ${confusion.first.family}. Stripes (\\): ${confusion.second.family}. These may look alike with this colour vision.`;
  }
}
