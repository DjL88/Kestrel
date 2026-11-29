/**
 * Score recipes by rendering them with the app's own tone maths against the owner's finished photo.
 *   npx tsx scripts/recipe-predictor/renderEval.ts <owner-pairs dir> <colour-sense dir>
 * Reads table.json + preds.json (loso.py). Also runs the CURRENT Auto (naturalAuto + planAuto + highlight guard, no subject mask)
 * on each camera-default preview and scores it on the same frames. Writes render.json (numbers per key; no paths).
 * Loss = mean Oklab distance to the owner's final (same measure the recipes were fitted with).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { applyPhotoEdit, DEFAULT_EDIT, type PhotoEdit } from '../../src/core/photoEdits';
import { naturalAuto } from '../../src/core/naturalAuto';
import { mergeAutoSuggestion } from '../../src/core/autoEnhance';
import { planAuto } from '../../src/core/unifiedAuto';
import { guardHighlights } from '../../src/core/autoHighlightGuard';
import { toOklab } from '../../src/core/colourCheck';
import { labOf, oklabLoss } from '../owner-pairs/fitMath';

interface Img { data: Uint8ClampedArray; width: number; height: number }
const load = (p: string): Img => {
  const d = jpeg.decode(readFileSync(p), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 512 });
  return { data: new Uint8ClampedArray(d.data.buffer, d.data.byteOffset, d.data.byteLength), width: d.width, height: d.height };
};
function resize(img: Img, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor((y * img.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.height) / h));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor((x * img.width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.width) / w));
      let r = 0, g = 0, b = 0, c = 0;
      for (let yy = y0; yy < y1; yy += 1) for (let xx = x0; xx < x1; xx += 1) { const i = (yy * img.width + xx) * 4; r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; c += 1; }
      const o = (y * w + x) * 4; out[o] = r / c; out[o + 1] = g / c; out[o + 2] = b / c; out[o + 3] = 255;
    }
  }
  return out;
}
const SLIDERS = ['exposure', 'shadows', 'highlights', 'whites', 'blacks', 'contrast', 'warmth', 'tint', 'vibrance', 'colour'] as const;
const toEdit = (v: readonly number[]): PhotoEdit => {
  const e: Record<string, number> = {};
  SLIDERS.forEach((k, i) => { e[k] = v[i]; });
  return { ...DEFAULT_EDIT, ...e } as unknown as PhotoEdit;
};
const fromEdit = (e: PhotoEdit): number[] => SLIDERS.map((k) => Number((e as unknown as Record<string, number | undefined>)[k] ?? 0));

/** Mean Oklab lightness, chroma and (a, b) of a picture. */
function stats(p: Uint8ClampedArray) {
  let L = 0, C = 0, a = 0, b = 0; const n = p.length / 4;
  for (let i = 0; i < p.length; i += 4) { const o = toOklab(p[i], p[i + 1], p[i + 2]); L += o[0]; C += Math.hypot(o[1], o[2]); a += o[1]; b += o[2]; }
  return { L: L / n, C: C / n, a: a / n, b: b / n };
}

/** The current in-app Auto on one camera-default preview, as runAuto.ts orders it (no subject mask: the detector does not run headless). */
function currentAuto(full: Img, iso: number | undefined) {
  const w = 640, h = Math.max(16, Math.round((640 * full.height) / full.width));
  const W = full.width >= full.height ? w : h, H = full.width >= full.height ? h : w;
  const px = resize(full, W, H);
  const base: PhotoEdit = DEFAULT_EDIT;
  const natural = naturalAuto({ pixels: px, width: W, height: H, segmentation: null, iso });
  const proposal = mergeAutoSuggestion(base, natural.edit).edit;
  const planned = planAuto({ pixels: px, width: W, height: H, base, proposal, natural, segmentation: null, species: null, photographyObservations: undefined, protectedKeys: [] });
  if (planned.verdict.kind !== 'improved') return { edit: base, verdict: planned.verdict.kind };
  const guard = guardHighlights({ pixels: px, width: W, height: H, base, proposal: planned.proposal });
  if (guard.action === 'none') return { edit: planned.proposal, verdict: 'improved' };
  if (!guard.satisfied) return { edit: base, verdict: 'held-by-guard' };
  return { edit: guard.edit, verdict: 'improved-guarded' };
}

const [dir, outDir] = [process.argv[2], process.argv[3]];
const table = JSON.parse(readFileSync(join(outDir, 'table.json'), 'utf8')) as { rows: { key: string; x: { log2_iso: number } }[] };
const preds = JSON.parse(readFileSync(join(outDir, 'preds.json'), 'utf8')) as { models: string[]; preds: Record<string, Record<string, number[]>> };
const result: Record<string, Record<string, unknown>> = {};
for (const { key, x } of table.rows) {
  const a = load(join(dir, 'previews', `${key}_rawcrop.jpg`)), b = load(join(dir, 'previews', `${key}_final.jpg`));
  const w = 256, h = Math.max(1, Math.round((256 * a.height) / a.width));
  const W = a.width >= a.height ? w : h, H = a.width >= a.height ? h : w;
  const src = resize(a, W, H), dst = resize(b, W, H), target = labOf(dst, 2), fin = stats(dst), raw0 = stats(src);
  const score = (edit: PhotoEdit) => {
    const px = new Uint8ClampedArray(src); applyPhotoEdit(px, edit);
    const s = stats(px);
    return { loss: oklabLoss(px, target, 2), dL: s.L - fin.L, dC: s.C - fin.C, dCast: Math.hypot(s.a - fin.a, s.b - fin.b) };
  };
  const rec: Record<string, unknown> = {};
  rec.identity = { ...score(DEFAULT_EDIT) };
  for (const m of preds.models) rec[m] = score(toEdit(preds.preds[key][m]));
  const auto = currentAuto(load(join(dir, 'previews', `${key}_raw.jpg`)), Math.round(2 ** x.log2_iso));
  rec.auto = { ...score(auto.edit), verdict: auto.verdict, edit: fromEdit(auto.edit) };
  rec.raw = { L: raw0.L, C: raw0.C, finalL: fin.L, finalC: fin.C };
  result[key] = rec;
}
writeFileSync(join(outDir, 'render.json'), JSON.stringify(result));
console.log('rendered', Object.keys(result).length);
