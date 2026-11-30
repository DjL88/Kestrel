/**
 * Draws a laid-out details plan: the same code for the live preview on Share and the full-size export in the worker,
 * so what you see is what you get.
 */
import { fitInside, type OverlayPlan } from './overlay';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function drawDetails(g: Ctx, src: CanvasImageSource, rect: { sx: number; sy: number; sw: number; sh: number }, plan: OverlayPlan) {
  if (plan.background) { g.fillStyle = plan.background; g.fillRect(0, 0, plan.width, plan.height); }
  const at = fitInside(rect.sw, rect.sh, plan.image);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, rect.sx, rect.sy, rect.sw, rect.sh, at.x, at.y, at.w, at.h);
  if (plan.shade) {
    const grad = g.createLinearGradient(0, plan.shade.y, 0, plan.shade.y + plan.shade.h);
    grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = grad; g.fillRect(0, plan.shade.y, plan.width, plan.shade.h);
  }
  for (const t of plan.texts) {
    let size = t.size;
    const font = () => `${t.weight} ${size}px "Plus Jakarta Sans", system-ui, sans-serif`;
    g.font = font();
    while (size > 6 && g.measureText(t.text).width > t.maxWidth) { size = Math.floor(size * 0.92); g.font = font(); }
    g.textAlign = t.align; g.textBaseline = 'alphabetic'; g.fillStyle = t.colour;
    g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = plan.background ? 0 : size * 0.25;
    g.fillText(t.text, t.x, t.y);
  }
  g.shadowBlur = 0;
}
