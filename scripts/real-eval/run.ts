/**
 * Headless evaluation of the app's Auto, colour advice and enhance loop on REAL photographs, one frame at a time.
 *
 *   npx tsx scripts/real-eval/run.ts --manifest <manifest.json> --out <folder>
 *
 * The manifest (kept OUTSIDE Git; it holds private paths) is a JSON array of
 *   { id, category, dev, camera?, final?, iso?, ev?, shutter?, aperture?, note? }
 * where `dev` is a JPEG made by Kestrel's own RAW develop (`crates/kestrel-raw/examples/develop_preview.rs`), `camera` the camera's
 * embedded JPEG and `final` the owner's own edited JPEG when one is paired. Nothing is written to those inputs, nothing is uploaded.
 *
 * It follows src/v2/engineClient/runAuto.ts step by step with the pure core functions, at the same 640 px analysis size. What is
 * a stand-in is written into the output (`standIns`): no subject detector runs in Node (so Auto is run without a subject mask, as
 * the app does when the detector is off or fails), the canvas render check uses `renderRecipePreview`, and the enhance loop's
 * "vision" is the deterministic critic from scripts/enhance-eval. It changes no Auto policy code.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { enhancePhoto, optionLabel } from '../../src/core/enhanceLoop';
import { estimateDetailSubject, lumaMap, observeFrame, lightness, type FrameStats } from '../../src/core/enhanceObserve';
import { naturalAuto, renderRecipePreview, sameRecipe, stageNaturalRecipe } from '../../src/core/naturalAuto';
import { mergeAutoSuggestion } from '../../src/core/autoEnhance';
import { guardHighlights } from '../../src/core/autoHighlightGuard';
import { superviseAutoRender } from '../../src/core/autoRenderSupervisor';
import { acceptedAutoChanges } from '../../src/core/autoSuggestionSummary';
import { planAuto, settleAfterRender, describePlan, type AutoPlan } from '../../src/core/unifiedAuto';
import { checkColour } from '../../src/core/colourCheck';
import { measureCastCurve, recastReport } from '../../src/core/castCurve';
import { colourVerdict, type ColourVerdict } from '../../src/core/colourVerdict';
import { preservationPolicy } from '../../src/core/photographyPolicy';
import { DEFAULT_EDIT, type PhotoEdit } from '../../src/core/photoEdits';
import { castDistance, downscale, loadJpeg, meanAbsLightnessDiff, jpegBase64, type Img } from '../enhance-eval/images';
import { standInVision } from '../enhance-eval/standInVision';
import jpeg from 'jpeg-js';

interface Entry { id: string; category: string; dev: string; camera?: string; final?: string; iso?: number | null; ev?: number | null; shutter?: number | null; aperture?: number | null; note?: string; model?: string; folder?: string }

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const BIG_LIFT_FALLBACK_UNITS = 1.2;
const NUMERIC_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'warmth', 'tint', 'vibrance', 'colour', 'saturation', 'clarity', 'dehaze', 'denoise', 'sharpen'] as const;
const r2 = (v: number) => Math.round(v * 100) / 100;

function writeJpeg(path: string, img: Img, edge: number, quality = 80) {
  const small = downscale(img, edge);
  const enc = jpeg.encode({ data: Buffer.from(small.rgba.buffer, small.rgba.byteOffset, small.rgba.byteLength), width: small.width, height: small.height }, quality);
  writeFileSync(path, enc.data);
}

/** Laplacian variance on the lightness of a picture area-averaged to a common long edge: a softness measure, higher = sharper. */
function sharpness(img: Img, edge = 1024): number {
  const s = downscale(img, edge);
  const L = new Float32Array(s.width * s.height);
  for (let i = 0; i < L.length; i += 1) L[i] = lightness(s.rgba[i * 4], s.rgba[i * 4 + 1], s.rgba[i * 4 + 2]);
  let sum = 0, sum2 = 0, n = 0;
  for (let y = 1; y < s.height - 1; y += 2) for (let x = 1; x < s.width - 1; x += 2) {
    const p = y * s.width + x;
    const v = 4 * L[p] - L[p - 1] - L[p + 1] - L[p - s.width] - L[p + s.width];
    sum += v; sum2 += v * v; n += 1;
  }
  const mean = sum / n;
  return (sum2 / n - mean * mean) * 1e4;
}

const stat = (s: FrameStats) => ({ p50: r2(s.p50), p95: r2(s.p95), p99: r2(s.p99), clipHigh: Math.round(s.clipHigh * 10000) / 10000, clipLow: Math.round(s.clipLow * 10000) / 10000,
  noise: s.noiseSigma === null ? null : r2(s.noiseSigma), spread: r2(s.spread), chroma: Math.round(s.meanChroma * 1000) / 1000,
  castStrength: s.cast ? Math.round(s.cast.strength * 1000) / 1000 : null, castDirection: s.cast ? s.cast.direction : null });

function recipeDiff(base: PhotoEdit, next: PhotoEdit): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of NUMERIC_KEYS) {
    const a = Number((base as unknown as Record<string, unknown>)[key] ?? 0), b = Number((next as unknown as Record<string, unknown>)[key] ?? 0);
    if (Math.abs(b - a) >= 0.005) out[key] = r2(b - a);
  }
  return out;
}

const verdictWords = (v: ColourVerdict) => [v.kind, ...v.more.map((m) => m.kind)].join('+');

/** What "Correct" would do for this verdict, applied as the editor does (App.tsx correctColour: slider points, 50 per edit unit). */
function applyFix(edit: PhotoEdit, fix: NonNullable<ColourVerdict['fix']>): PhotoEdit {
  const next: PhotoEdit = { ...edit };
  const key = fix.setting === 'temperature' ? 'warmth' : fix.setting === 'tint' ? 'tint' : 'colour';
  const units = fix.delta / 50;
  (next as unknown as Record<string, number>)[key] = Math.max(-1, Math.min(1, Number((edit as unknown as Record<string, unknown>)[key] ?? 0) + units));
  return next;
}

async function frame(e: Entry, out: string) {
  const t0 = Date.now();
  const dev = loadJpeg(e.dev);
  const analysis = downscale(dev, 640);
  const { rgba: px, width, height } = analysis;
  const base: PhotoEdit = DEFAULT_EDIT;
  const iso = e.iso ?? undefined;

  // 1. natural Auto and the unified plan, exactly the order of runAuto.ts (no subject: the detector does not run headless).
  const natural = naturalAuto({ pixels: px, width, height, segmentation: null, iso });
  const global = mergeAutoSuggestion(base, natural.edit).edit;
  const input = { pixels: px, width, height, base, natural, segmentation: null, species: null, photographyObservations: undefined, protectedKeys: [] as string[] };
  const guardNotes: string[] = [];
  let guardClip: { before: number; proposal: number; after: number; action: string } | null = null;
  const planGuarded = (proposal: PhotoEdit): AutoPlan => {
    const planned = planAuto({ ...input, proposal });
    if (planned.verdict.kind !== 'improved') return planned;
    const guard = guardHighlights({ pixels: px, width, height, base, proposal: planned.proposal });
    guardClip = { before: guard.clipBefore, proposal: guard.clipProposal, after: guard.clipAfter, action: guard.action };
    if (guard.action === 'none') return planned;
    if (!guard.satisfied) { guardNotes.push('held: lifting would blow the highlights'); return { ...planned, proposal: base, verdict: { kind: 'cannot-improve-safely', reason: 'Lifting this photo would blow out its highlights, so it was left as it is' } }; }
    guardNotes.push(guard.action);
    return { ...planned, proposal: guard.edit };
  };
  let naturalPlan = planGuarded(global);
  let plan = naturalPlan;
  const recipes: { id: string; edit: PhotoEdit }[] = [];
  if (naturalPlan.verdict.kind === 'improved') {
    recipes.push({ id: 'natural', edit: naturalPlan.proposal });
    const { scene } = natural;
    if (scene.referenceP98 > 0.82 && scene.brightTextured > 0.015) {
      const balanced = stageNaturalRecipe(px, width, height, base, { ...naturalPlan.proposal,
        highlights: Math.max(-0.8, Math.min(naturalPlan.proposal.highlights ?? 0, base.highlights ?? 0) - 0.25), contrast: Math.max(-0.6, (naturalPlan.proposal.contrast ?? 0) - 0.2) }, null);
      if (!sameRecipe(base, balanced.edit) && !sameRecipe(naturalPlan.proposal, balanced.edit)) recipes.push({ id: 'balanced', edit: balanced.edit });
    }
  }
  // The render check (canvas in the app; renderRecipePreview here).
  const renderCheck = (list: { id: string; edit: PhotoEdit }[]) => {
    const ref = renderRecipePreview(px, width, height, base);
    const safe: { id: string; edit: PhotoEdit }[] = []; const rejected: string[] = [];
    for (const r of list) {
      const review = superviseAutoRender({ data: ref, width, height }, { data: renderRecipePreview(px, width, height, r.edit), width, height });
      if (review.safe) safe.push(r); else rejected.push(review.reason);
    }
    return { safe, rejected };
  };
  let rendered = recipes.length ? renderCheck(recipes) : { safe: [] as typeof recipes, rejected: [] as string[] };
  let usedFallback = false;
  if (natural.edit.exposure > BIG_LIFT_FALLBACK_UNITS && recipes.length && !rendered.safe.length && recipes.some((r) => r.id === 'natural')) {
    const gentler = planGuarded({ ...global, exposure: Math.min(global.exposure ?? 0, BIG_LIFT_FALLBACK_UNITS) });
    if (gentler.verdict.kind === 'improved') {
      const retry = renderCheck([{ id: 'natural', edit: gentler.proposal }]);
      if (retry.safe.length) { rendered = { safe: retry.safe, rejected: [...rendered.rejected, ...retry.rejected] }; plan = gentler; naturalPlan = gentler; usedFallback = true; }
    }
  }
  plan = settleAfterRender({ plan, naturalPlan, base, recipeCount: recipes.length, candidateEdits: rendered.safe.map((c) => c.edit), rejected: rendered.rejected });
  const improved = rendered.safe.some((c) => c.edit === plan.proposal);
  const chosen: PhotoEdit = improved ? plan.proposal : base;
  const described = describePlan(plan);

  // 2. colour advice, as the editor shows it: the report is of the UNEDITED analysis picture; only the cast is re-measured per recipe.
  const subjectStandIn = estimateDetailSubject(lumaMap(px, width * height), width, height);
  const subjectMap = subjectStandIn && subjectStandIn.confidence !== 'low' ? subjectStandIn.weights : undefined;
  const colourOf = (subject?: Float32Array) => {
    const report = checkColour({ after: { data: px, width, height }, ...(subject ? { subject } : {}) });
    const curve = measureCastCurve({ pixels: px, width, height, ...(subject ? { subject } : {}), expectWarm: false }) ?? undefined;
    return { report, curve, verdictAt: (edit: PhotoEdit) => colourVerdict(curve ? recastReport(report, curve, edit) : report) };
  };
  const noSubject = colourOf(undefined);
  const withSubject = colourOf(subjectMap);
  const clickCorrect = (c: ReturnType<typeof colourOf>) => {
    // Press "Correct" up to three times as a person would, re-reading the verdict each time.
    let edit = chosen; let v = c.verdictAt(edit); const trail = [verdictWords(v)];
    for (let i = 0; i < 3 && v.fix; i += 1) { edit = applyFix(edit, v.fix); v = c.verdictAt(edit); trail.push(verdictWords(v)); }
    return { trail, cleared: v.kind === 'normal' || v.kind === 'castLeft' || v.kind === 'castNatural', final: v.kind };
  };
  const cast = (c: ReturnType<typeof colourOf>) => c.report.findings.find((f) => f.id === 'cast');
  const strong = (c: ReturnType<typeof colourOf>) => c.report.findings.filter((f) => f.id === 'strongColour' || f.id === 'clippedColour').map((f) => `${f.id}:${(f as { share: number }).share.toFixed(2)}:${(f as { families: string[] }).families.join('/')}`);

  // 3. renders at 1024 px for the sheets, and measures at 640.
  const autoPx = renderRecipePreview(px, width, height, chosen);
  const beforeStats = observeFrame(px, width, height), autoStats = observeFrame(autoPx, width, height);
  const dev1024 = downscale(dev, 1024);
  const auto1024: Img = { rgba: renderRecipePreview(dev1024.rgba, dev1024.width, dev1024.height, chosen), width: dev1024.width, height: dev1024.height };
  writeJpeg(join(out, `${e.id}_dev.jpg`), dev1024, 1024); writeJpeg(join(out, `${e.id}_auto.jpg`), auto1024, 1024);

  // 4. the enhance loop at its own 600 px working size (stand-in critic).
  const loopIn = downscale(dev, 600);
  const meta = { evCompensation: e.ev ?? null, shutterSeconds: e.shutter ?? null, iso: e.iso ?? null, aperture: e.aperture ?? null };
  const loop = await enhancePhoto({ pixels: loopIn.rgba, width: loopIn.width, height: loopIn.height, vision: standInVision, meta, iso });
  const fav = loop.favourite !== null ? loop.options[loop.favourite] : null;
  const loopStats = fav ? observeFrame(fav.pixels, loopIn.width, loopIn.height) : null;
  const loopB = observeFrame(loopIn.rgba, loopIn.width, loopIn.height);
  if (fav) writeJpeg(join(out, `${e.id}_loop.jpg`), { rgba: fav.pixels, width: loopIn.width, height: loopIn.height }, 600);

  // 5. the camera's own picture and the owner's final.
  const cam = e.camera ? loadJpeg(e.camera) : null;
  const devSoft = sharpness(dev), camSoft = cam ? sharpness(cam) : null;
  const camStats = cam ? stat(observeFrame(downscale(cam, 640).rgba, downscale(cam, 640).width, downscale(cam, 640).height)) : null;
  let finalCmp: Record<string, unknown> | null = null;
  if (e.final) {
    const fin = loadJpeg(e.final);
    const aspect = (i: Img) => i.width / i.height;
    if (Math.abs(aspect(fin) / aspect(dev) - 1) < 0.03) {
      const common = (i: Img) => downscale(i, 256);
      const f256 = common(fin);
      const fit = (i: Img): Img => { const s = common(i); return s.width === f256.width && s.height === f256.height ? s : downscale({ rgba: s.rgba, width: s.width, height: s.height }, Math.max(f256.width, f256.height)); };
      const sameSize = (a: Img, b: Img) => a.width === b.width && a.height === b.height;
      const d256 = fit(dev), a256 = fit({ rgba: renderRecipePreview(downscale(dev, 256).rgba, downscale(dev, 256).width, downscale(dev, 256).height, chosen), width: downscale(dev, 256).width, height: downscale(dev, 256).height });
      const l256 = fav ? fit({ rgba: fav.pixels, width: loopIn.width, height: loopIn.height }) : null;
      const c256 = cam ? fit(cam) : null;
      if (sameSize(f256, d256) && sameSize(f256, a256)) {
        const fs = observeFrame(f256.rgba, f256.width, f256.height), ds = observeFrame(d256.rgba, d256.width, d256.height);
        finalCmp = {
          // Mean absolute lightness difference and colour-balance distance to the owner's final (lower = closer).
          lightDevVsFinal: r2(meanAbsLightnessDiff(d256, f256) * 100) , lightAutoVsFinal: r2(meanAbsLightnessDiff(a256, f256) * 100),
          lightLoopVsFinal: l256 && sameSize(l256, f256) ? r2(meanAbsLightnessDiff(l256, f256) * 100) : null,
          lightCameraVsFinal: c256 && sameSize(c256, f256) ? r2(meanAbsLightnessDiff(c256, f256) * 100) : null,
          castDevVsFinal: r2(castDistance(d256, f256) * 100), castAutoVsFinal: r2(castDistance(a256, f256) * 100),
          // The direction the owner moved the picture, and the direction Auto moved it.
          ownerMedianShift: r2(fs.p50 - ds.p50), autoMedianShift: r2(autoStats.p50 - beforeStats.p50), finalP50: r2(fs.p50), finalP99: r2(fs.p99), finalClipHigh: r2(fs.clipHigh * 100),
        };
      }
    } else finalCmp = { skipped: `aspect differs (${fin.width}x${fin.height})` };
  }

  const advice = { castNoSubject: cast(noSubject)?.id ? (cast(noSubject) as { direction: string; amount: string }).direction + '/' + (cast(noSubject) as { amount: string }).amount : null,
    castWithStandInSubject: cast(withSubject) ? (cast(withSubject) as { direction: string; amount: string }).direction + '/' + (cast(withSubject) as { amount: string }).amount : null };
  return {
    id: e.id, category: e.category, folder: e.folder ?? null, model: e.model ?? null, note: e.note ?? null,
    exif: { iso: e.iso ?? null, ev: e.ev ?? null, shutter: e.shutter ?? null, aperture: e.aperture ?? null },
    devSize: [dev.width, dev.height], cameraSize: cam ? [cam.width, cam.height] : null,
    firstView: { devSharpness: r2(devSoft), cameraSharpness: camSoft === null ? null : r2(camSoft), devP50: r2(beforeStats.p50), cameraP50: camStats ? camStats.p50 : null },
    auto: { verdict: plan.verdict.kind, reason: plan.verdict.kind === 'cannot-improve-safely' ? plan.verdict.reason : null, headline: described.headline, improved,
      outcome: plan.verdict.kind === 'improved' ? plan.verdict.outcome : null, changes: recipeDiff(base, chosen), summary: acceptedAutoChanges(base, chosen).map((c) => c.key === 'subjectMask' ? 'subjectMask' : `${c.key}${c.direction === 'up' ? '+' : '-'}`),
      candidates: rendered.safe.map((c) => c.id), rejected: rendered.rejected, guard: guardClip, guardNotes, usedFallback, scene: natural.scene.kind, reference: natural.scene.reference,
      referenceMedian: r2(natural.scene.referenceMedian), referenceP98: r2(natural.scene.referenceP98), heldBack: natural.heldBack, abstained: natural.abstained, notes: natural.notes },
    before: stat(beforeStats), afterAuto: stat(autoStats),
    colour: { palette: noSubject.report.palette.slice(0, 3).map((p) => `${p.family}:${Math.round(p.share * 100)}%`), strong: strong(noSubject),
      verdictBefore: verdictWords(noSubject.verdictAt(base)), verdictAfterAuto: verdictWords(noSubject.verdictAt(chosen)), clickCorrect: clickCorrect(noSubject),
      verdictBeforeWithSubject: verdictWords(withSubject.verdictAt(base)), clickCorrectWithSubject: clickCorrect(withSubject), ...advice },
    loop: { reading: loop.exposure.reading, readingConfidence: r2(loop.exposure.confidence), options: loop.options.map((o) => ({ style: optionLabel(o.style, loop.exposure.reading === 'ambiguous'), outcome: o.outcome, rounds: o.rounds.length, stop: o.stopReason })),
      favourite: fav ? optionLabel(fav.style, loop.exposure.reading === 'ambiguous') : null, favouriteBy: loop.favouriteBy, advice: loop.advice, before: stat(loopB), after: loopStats ? stat(loopStats) : null,
      rules: loop.guidance.rules.map((r) => r.id) },
    vsFinal: finalCmp, camera: camStats, ms: Date.now() - t0,
    standIns: ['no subject detector (Auto runs without a subject mask)', 'renderRecipePreview in place of the canvas render check', 'loop vision = deterministic stand-in critic'],
  };
}

async function main() {
  const manifest = resolve(arg('manifest') ?? '');
  const out = resolve(arg('out') ?? 'real-eval-out');
  const only = arg('only');
  mkdirSync(out, { recursive: true });
  const entries: Entry[] = JSON.parse(readFileSync(manifest, 'utf8'));
  const results: unknown[] = [];
  for (const e of entries) {
    if (only && e.id !== only) continue;
    try {
      const r = await frame(e, out);
      results.push(r);
      console.log(`${e.id.padEnd(12)} ${e.category.padEnd(14)} auto=${r.auto.verdict.padEnd(21)} ${JSON.stringify(r.auto.changes)} colour=${r.colour.verdictBefore} loop=${r.loop.favourite} (${r.ms} ms)`);
    } catch (error) { console.log(`${e.id} FAILED ${(error as Error).message}`); results.push({ id: e.id, category: e.category, failed: (error as Error).message }); }
  }
  writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 1));
  void jpegBase64;
}

main().catch((error) => { console.error(error); process.exit(1); });
