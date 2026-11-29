// Browser only: draws crop boxes and mask outlines on a photo. Outlines are always a DOUBLE line (dark under light, and
// dashed for crops), so they read without colour. A soft tint on a mask is extra, never the only cue.
import { maskEdge, dilate, maskValuesFromRgba, boxPixels } from './cards.js';

const newCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const copy = (src) => { const c = newCanvas(src.width, src.height); c.getContext('2d').drawImage(src, 0, 0); return c; };

// The photo with the proposed crop as a double dashed outline (dark dashes under light dashes, offset so they interlock).
export function drawCropOverlay(photo, box) {
  const c = copy(photo); const g = c.getContext('2d');
  const r = boxPixels(box, c.width, c.height);
  const lw = Math.max(2, Math.round(c.width / 300));
  g.save(); g.beginPath(); g.rect(0, 0, c.width, c.height); g.rect(r.x, r.y, r.w, r.h); g.fillStyle = 'rgba(0,0,0,0.35)'; g.fill('evenodd'); g.restore();
  g.lineJoin = 'miter';
  const dash = lw * 5;
  g.setLineDash([dash, dash]); g.lineDashOffset = 0; g.strokeStyle = '#000'; g.lineWidth = lw * 2.2; g.strokeRect(r.x + lw, r.y + lw, r.w - lw * 2, r.h - lw * 2);
  g.lineDashOffset = dash; g.strokeStyle = '#fff'; g.lineWidth = lw; g.strokeRect(r.x + lw, r.y + lw, r.w - lw * 2, r.h - lw * 2);
  return c;
}

// The cropped result on its own.
export function drawCropped(photo, box) {
  const r = boxPixels(box, photo.width, photo.height);
  const c = newCanvas(r.w, r.h);
  c.getContext('2d').drawImage(photo, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  return c;
}

function polygonPath(g, rings, w, h) {
  g.beginPath();
  for (const ring of rings) { ring.forEach(([x, y], i) => (i ? g.lineTo(x * w, y * h) : g.moveTo(x * w, y * h))); g.closePath(); }
}

// The photo with the mask: a faint tint inside, and a double stroke (dark outer, light inner) along its edge.
export async function drawMaskOverlay(photo, candidate, maskImage) {
  const c = copy(photo); const g = c.getContext('2d'); const w = c.width; const h = c.height;
  if (candidate.kind === 'polygon') {
    g.save(); polygonPath(g, candidate.polygons, w, h); g.fillStyle = 'rgba(120,170,255,0.22)'; g.fill('evenodd'); g.restore();
    const lw = Math.max(1.5, w / 400);
    g.lineJoin = 'round';
    polygonPath(g, candidate.polygons, w, h); g.strokeStyle = '#000'; g.lineWidth = lw * 3; g.stroke();
    polygonPath(g, candidate.polygons, w, h); g.strokeStyle = '#fff'; g.lineWidth = lw; g.stroke();
    return c;
  }
  const m = newCanvas(w, h); const mg = m.getContext('2d', { willReadFrequently: true });
  mg.drawImage(maskImage, 0, 0, w, h);
  const values = maskValuesFromRgba(mg.getImageData(0, 0, w, h).data, w * h);
  const edge = maskEdge(values, w, h);
  const wide = dilate(edge, w, h, 2);
  const img = g.getImageData(0, 0, w, h); const d = img.data;
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (edge[i]) { d[o] = d[o + 1] = d[o + 2] = 255; }
    else if (wide[i]) { d[o] = d[o + 1] = d[o + 2] = 0; }
    else if (values[i] >= 128) { d[o] = d[o] * 0.78 + 120 * 0.22; d[o + 1] = d[o + 1] * 0.78 + 170 * 0.22; d[o + 2] = d[o + 2] * 0.78 + 255 * 0.22; }
  }
  g.putImageData(img, 0, 0);
  return c;
}
