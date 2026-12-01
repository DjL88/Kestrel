import assert from 'node:assert/strict';
import test from 'node:test';
import { autoDevelop, recipeAtStrength, type AutoDevelopInput, type AutoDevelopResult } from './autoDevelop';
import { DEFAULT_EDIT, type PhotoEdit } from './photoEdits';
import { master16Blocker } from './master16';
import { renderRecipePreview } from './naturalAuto';
import { closeRobinGreen, darkBackgroundBird, robinBrightBokeh, underexposedFlat, woodlandDarkBird, type SyntheticScene } from './syntheticScenes';
import { readMood } from './autoFinish';

type Subject = NonNullable<AutoDevelopInput['subject']>;

/** A classical-subject result for a synthetic scene (its ground-truth mask), optionally at a smaller finder size. */
function subjectOf(scene: SyntheticScene, confidence: Subject['confidence'], finderScale = 1): Subject {
  const fw = Math.round(scene.width * finderScale), fh = Math.round(scene.height * finderScale);
  const weights = new Float32Array(fw * fh);
  let covered = 0;
  for (let y = 0; y < fh; y += 1) for (let x = 0; x < fw; x += 1) {
    const v = scene.subject[Math.min(scene.height - 1, Math.floor(y / finderScale)) * scene.width + Math.min(scene.width - 1, Math.floor(x / finderScale))];
    weights[y * fw + x] = v; covered += v;
  }
  return { grid: scene.grid, weights, box: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 }, confidence, method: 'focus-and-separation', coverage: covered / (fw * fh) };
}

const run = (scene: SyntheticScene, subject: Subject | null, iso?: number): AutoDevelopResult =>
  autoDevelop({ rgba: scene.pixels, width: scene.width, height: scene.height, iso, subject });

const whiteShare = (data: Uint8ClampedArray) => {
  let white = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] >= 254 && data[i + 1] >= 254 && data[i + 2] >= 254) white += 1;
  return white / (data.length / 4);
};

/** Every recipe Auto makes must be one the 16-bit TIFF export accepts, with no learned result and no saturation push. */
function assertExportable(result: AutoDevelopResult) {
  assert.equal(master16Blocker(result.recipe, undefined), null, `16-bit export refused ${JSON.stringify(result.recipe)}`);
  assert.equal(result.recipe.trueDetailAi, undefined);
  assert.equal(result.recipe.colour, 0, 'saturation is never pushed');
  assert.ok((result.recipe.vibrance ?? 0) <= 0.15, 'vibrance stays small');
  assert.ok((result.recipe.masks?.length ?? 0) <= 12);
  assert.ok(result.steps.length > 0);
}

test('a dim subject on a near-black scene is lifted decisively, and no highlights are newly clipped', () => {
  const scene = darkBackgroundBird(50);
  const result = run(scene, subjectOf(scene, 'high'), 400);
  assert.equal(result.verdict, 'improved');
  assert.ok(result.recipe.exposure >= 1, `exposure ${result.recipe.exposure} should be at least +1 unit`);
  assert.ok(result.steps.some((s) => s.key === 'didLift'));
  const before = whiteShare(scene.pixels);
  const after = whiteShare(renderRecipePreview(scene.pixels, scene.width, scene.height, result.recipe));
  assert.ok(after - before <= 0.005, `pure white grew by ${((after - before) * 100).toFixed(2)} pp`);
  assertExportable(result);
});

test('without a trusted subject the dark frame is still lifted, whole-frame only', () => {
  const scene = darkBackgroundBird(50);
  for (const subject of [null, subjectOf(scene, 'low')]) {
    const result = run(scene, subject, 400);
    assert.equal(result.recipe.masks, undefined, 'a low-confidence or missing subject gets no masks');
    assert.equal(result.denoise.background, 0);
    assert.ok(result.recipe.exposure > 0);
    assertExportable(result);
  }
});

test('Subject stands out: on a trusted subject the background is made a little darker, checked, and never without a subject', () => {
  const scene = darkBackgroundBird(50);
  const result = run(scene, subjectOf(scene, 'high'), 400);
  const separation = result.recipe.masks?.find((m) => m.id === 'auto-separation');
  assert.ok(separation, 'a trusted subject gets the separation');
  assert.equal(separation.kind, 'subject');
  assert.equal(separation.invert, true, 'it is the background');
  assert.deepEqual(separation.edit, { exposure: -0.3 }, 'gentle: about -0.12 EV, nothing else');
  // The edit with it adds no clipping over the edit without it.
  const without = { ...result.recipe, masks: result.recipe.masks!.filter((m) => m.id !== 'auto-separation') };
  const withIt = renderRecipePreview(scene.pixels, scene.width, scene.height, result.recipe);
  const withoutIt = renderRecipePreview(scene.pixels, scene.width, scene.height, without);
  assert.ok(whiteShare(withIt) <= whiteShare(withoutIt));
  assertExportable(result);
  for (const subject of [null, subjectOf(scene, 'low')]) {
    assert.equal(run(scene, subject, 400).recipe.masks?.some((m) => m.id === 'auto-separation') ?? false, false);
  }
});

test('a low-confidence subject at high ISO gets global denoise but no background mask', () => {
  const scene = darkBackgroundBird(50);
  const result = run(scene, subjectOf(scene, 'low'), 6400);
  assert.equal(result.recipe.masks, undefined);
  assert.ok(result.recipe.exposure > 0);
  assert.ok(result.denoise.global > 0);
  assertExportable(result);
});

test('a lift at ISO 6400 always brings denoise, with the background denoised more than the subject', () => {
  const scene = darkBackgroundBird(50);
  const result = run(scene, subjectOf(scene, 'high'), 6400);
  assert.equal(result.verdict, 'improved');
  assert.ok(result.recipe.exposure > 0);
  assert.ok((result.recipe.denoiseOwn ?? 0) > 0 && result.denoise.global === result.recipe.denoiseOwn);
  assert.ok(result.denoise.background > result.denoise.subject && result.denoise.subject > 0);
  const ids = result.recipe.masks?.map((m) => m.id) ?? [];
  const back = ids.indexOf('auto-denoise-background');
  assert.ok(back >= 0 && ids[back + 1] === 'auto-denoise', 'background then subject: the regional denoise pair');
  assert.equal(result.recipe.masks?.[back].invert, true);
  assert.ok(result.steps.some((s) => s.key === 'didDenoise') && result.steps.some((s) => s.key === 'didBackgroundDenoise'));
  assertExportable(result);

  const flat = underexposedFlat();
  const noSubject = run(flat, null, 6400);
  assert.ok(noSubject.recipe.exposure > 0 && noSubject.denoise.global > 0, JSON.stringify(noSubject.recipe));
  assertExportable(noSubject);
});

test('denoise scales with ISO and never appears at low ISO', () => {
  const scene = darkBackgroundBird(50);
  const low = run(scene, subjectOf(scene, 'high'), 200);
  assert.equal(low.recipe.denoiseOwn, undefined);
  assert.deepEqual(low.denoise, { global: 0, background: 0, subject: 0 });
  const mid = run(scene, subjectOf(scene, 'high'), 1000);
  const high = run(scene, subjectOf(scene, 'high'), 12800);
  assert.ok(mid.denoise.global > 0 && high.denoise.global > mid.denoise.global, `${mid.denoise.global} -> ${high.denoise.global}`);
});

test('a well-exposed frame with its full tonal range is left alone: looks good, no change', () => {
  const scene = darkBackgroundBird(130);
  const result = run(scene, subjectOf(scene, 'high'), 400);
  assert.equal(result.verdict, 'looks-good', `${scene.name}: ${JSON.stringify(result.recipe)}`);
  assert.deepEqual(result.recipe, DEFAULT_EDIT);
  assert.deepEqual(result.steps, [{ key: 'didNothing' }]);
  assert.equal(result.reason, null);
});

test('a well-exposed but flat frame gets only the minimal finishing edit: no lift, no colour change', () => {
  const scene = closeRobinGreen();
  const result = run(scene, subjectOf(scene, 'high'), 400);
  assert.notEqual(result.verdict, 'left-as-shot');
  const r = result.recipe;
  assert.equal(r.exposure, 0);
  assert.equal(r.warmth, 0);
  assert.equal(r.tint, undefined);
  assert.ok((r.contrast ?? 0) <= 0.3 && (r.whites ?? 0) <= 1 && (r.blacks ?? 0) >= -1, JSON.stringify(r));
  for (const m of r.masks ?? []) assert.ok(!m.edit.exposure && !m.edit.shadows, 'no subject lift on a well-exposed frame');
  assertExportable(result);
});

test('a bright background is not lifted; a trusted subject is lifted locally instead', () => {
  const scene = robinBrightBokeh();
  const result = run(scene, subjectOf(scene, 'high'), 400);
  assert.ok(result.recipe.exposure <= 0, `global exposure ${result.recipe.exposure}`);
  if (result.verdict === 'improved') {
    const subject = result.recipe.masks?.find((m) => m.id === 'auto-subject');
    assert.ok(subject && !subject.invert && (subject.edit.exposure ?? 0) > 0);
  }
  assertExportable(result);
});

test('dark noisy woodland at high ISO: any lift carries denoise, and the recipe exports', () => {
  const scene = woodlandDarkBird();
  const result = run(scene, subjectOf(scene, 'medium'), 3200);
  if (result.recipe.exposure > 0) assert.ok(result.denoise.global > 0);
  if (result.verdict === 'left-as-shot') {
    assert.ok(['reasonWouldClip', 'reasonWouldLoseDetail', 'reasonColourShift', 'reasonNoSafeEdit'].includes(result.reason ?? ''));
    assert.deepEqual(result.recipe, DEFAULT_EDIT);
  }
  assertExportable(result);
});

test('a large input is analysed on a small copy, with subject weights from a smaller finder', () => {
  const scene = darkBackgroundBird(50, 960, 720);
  const result = run(scene, subjectOf(scene, 'high', 0.5), 400);
  assert.equal(result.verdict, 'improved');
  assert.ok(result.recipe.exposure >= 1);
  assertExportable(result);
});

test('unusable input is left as shot with a reason', () => {
  const result = autoDevelop({ rgba: new Uint8ClampedArray(8 * 8 * 4), width: 8, height: 8, subject: null });
  assert.equal(result.verdict, 'left-as-shot');
  assert.equal(result.reason, 'reasonNoSafeEdit');
  assert.deepEqual(result.recipe, DEFAULT_EDIT);
});

test('the same input gives the same output', () => {
  const scene = darkBackgroundBird(50);
  const a = run(scene, subjectOf(scene, 'high'), 6400);
  const b = run(scene, subjectOf(scene, 'high'), 6400);
  assert.deepEqual(a, b);
});

test('recipeAtStrength: 0 is the photo as shot, 1 is the recipe, between is a blend', () => {
  const scene = darkBackgroundBird(50);
  const { recipe } = run(scene, subjectOf(scene, 'high'), 6400);
  assert.ok(recipe.masks?.length);
  assert.deepEqual(recipeAtStrength(recipe, 0), DEFAULT_EDIT);
  assert.deepEqual(recipeAtStrength(recipe, -1), DEFAULT_EDIT);
  assert.deepEqual(recipeAtStrength(recipe, 1), recipe);
  assert.deepEqual(recipeAtStrength(recipe, 2), recipe);
  const half = recipeAtStrength(recipe, 0.5);
  assert.equal(half.exposure, Math.round(recipe.exposure * 50) / 100);
  assert.equal(half.denoiseOwn, Math.round((recipe.denoiseOwn ?? 0) * 50) / 100);
  const back = half.masks?.find((m) => m.id === 'auto-denoise-background');
  const full = recipe.masks?.find((m) => m.id === 'auto-denoise-background');
  assert.equal(back?.edit.denoiseLuminance, Math.round((full?.edit.denoiseLuminance ?? 0) * 50) / 100);
  assert.equal(master16Blocker(half, undefined), null);
  // The input recipe is never changed.
  const copy: PhotoEdit = JSON.parse(JSON.stringify(recipe));
  recipeAtStrength(recipe, 0.3);
  assert.deepEqual(recipe, copy);
});

test('own denoise is set from the ISO alone: the renderer adds the lift, so it is never counted twice', () => {
  // Stored slider = denoiseBudget(iso, 0) - 0.6; ownDenoiseStrength then multiplies by the lift budget at render time.
  for (const [iso, expected] of [[3200, 0.6], [6400, 0.8]] as const) {
    for (const median of [18, 35]) {
      const scene = darkBackgroundBird(median);
      const result = run(scene, subjectOf(scene, 'high'), iso);
      if (result.recipe.exposure > 0) {
        assert.equal(result.recipe.denoiseOwn, expected, `ISO ${iso}, lift ${result.recipe.exposure}: ${result.recipe.denoiseOwn}`);
        const rendered = Math.min(1, (expected / 2) * Math.min(2, 1 + 0.3 * Math.min(4, result.recipe.exposure * 0.4)));
        assert.ok(rendered < 0.95, `rendered strength ${rendered} should not sit at the cap`);
      }
    }
  }
});

test('a well-exposed frame at ISO 6400 is denoised without a lift (own denoise and colour noise); at ISO 400 it is not', () => {
  const scene = darkBackgroundBird(130);
  const high = run(scene, subjectOf(scene, 'high'), 6400);
  assert.equal(high.verdict, 'improved');
  assert.ok(!(high.recipe.exposure > 0), 'no lift');
  assert.ok((high.recipe.denoiseOwn ?? 0) > 0 && (high.recipe.denoise ?? 0) > 0, JSON.stringify(high.recipe));
  assert.ok(high.steps.some((s) => s.key === 'didDenoise'));
  assertExportable(high);
  const low = run(scene, subjectOf(scene, 'high'), 400);
  assert.equal(low.recipe.denoiseOwn, undefined);
  assert.equal(low.recipe.denoise, undefined);
  // Colour noise reduction grows with ISO and stays within its limit.
  const higher = run(scene, subjectOf(scene, 'high'), 25600);
  assert.ok((higher.recipe.denoise ?? 0) >= (high.recipe.denoise ?? 0) && (higher.recipe.denoise ?? 0) <= 1.2);
});

test('a storm-sky frame with a lit subject keeps its brightness (no global lift); the same frame without the lit subject is lifted', async () => {
  const W = 240, H = 160;
  const scene = (bird: number) => {
    const px = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      let c: number[];
      if (Math.hypot(x - 120, y - 44) < 4) c = [bird, bird - 5, bird - 15];
      else if (y < H * 0.55) { const v = 112 + Math.round(4 * Math.sin(x / 30)); c = [v - 2, v, v + 4]; }
      else { const t = ((x * 7 + y * 13) % 9) * 6; c = [20 + t / 2, 45 + t, 18 + t / 3]; }
      px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255;
    }
    return px;
  };
  const mean = (p: Uint8ClampedArray) => { let s = 0; for (let i = 0; i < p.length; i += 4) s += 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2]; return s / (p.length / 4) / 255; };
  const moody = scene(230);
  const kept = autoDevelop({ rgba: moody, width: W, height: H, iso: 1600, subject: null });
  assert.ok(!(kept.recipe.exposure > 0), `no global lift: ${JSON.stringify(kept.recipe)}`);
  assert.equal(kept.recipe.whites, undefined);
  assert.equal(kept.recipe.warmth, 0, 'the storm light keeps its colour');
  const { denoiseOwn: _o, denoise: _d, ...tone } = kept.recipe;
  assert.ok(Math.abs(mean(renderRecipePreview(moody, W, H, tone)) - mean(moody)) < 0.02, 'mean brightness kept');
  assert.ok((kept.recipe.denoiseOwn ?? 0) > 0, 'ISO 1600 is still denoised');
  // Nothing lit in it: an underexposed frame, lifted as before.
  const flat = autoDevelop({ rgba: scene(115), width: W, height: H, iso: 400, subject: null });
  assert.ok(flat.recipe.exposure > 0, JSON.stringify(flat.recipe));
  // Minus EV from the camera is a cue on its own (with a dark sky), and it holds the lift back too.
  const dull = scene(115);
  const biased = autoDevelop({ rgba: dull, width: W, height: H, iso: 400, subject: null, exposureBiasEv: -1 });
  assert.ok(!(biased.recipe.exposure > 0), JSON.stringify(biased.recipe));
});

test('ISO 1000 with no tone change still gets own denoise and colour noise reduction', () => {
  const scene = darkBackgroundBird(130);
  const result = run(scene, subjectOf(scene, 'high'), 1000);
  assert.ok((result.recipe.denoiseOwn ?? 0) > 0 && (result.recipe.denoise ?? 0) > 0, JSON.stringify(result.recipe));
  assert.ok(result.steps.some((s) => s.key === 'didDenoise'));
  assertExportable(result);
});

test('a storm-sky frame with a dim trusted subject: the subject alone is lifted (at most 0.75), the frame is not; a rejected lift is reported, never applied', () => {
  const W = 240, H = 160;
  // A grey storm sky over a dim perched bird with one small lit patch (what is exposed for), on a dark foreground.
  const stormBird = (body: number, ground: [number, number, number]) => {
    const pixels = new Uint8ClampedArray(W * H * 4);
    const mask = new Float32Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      let c: number[];
      if (((x - 120) / 26) ** 2 + ((y - 92) / 16) ** 2 < 1) {
        mask[y * W + x] = 1;
        const t = 6 * Math.sin(x * 0.9 + y * 0.4);
        c = Math.hypot(x - 108, y - 86) < 4 ? [235, 228, 215] : [body + t, body - 3 + t, body - 6 + t];
      } else if (y < H * 0.55) { const v = 112 + Math.round(4 * Math.sin(x / 30)); c = [v - 2, v, v + 4]; }
      else { const t = ((x * 7 + y * 13) % 9) * 3; c = [ground[0] + t, ground[1] + t, ground[2] + t]; }
      pixels[i] = c[0]; pixels[i + 1] = c[1]; pixels[i + 2] = c[2]; pixels[i + 3] = 255;
    }
    const gw = 32, gh = 24, bytes = new Uint8Array(gw * gh);
    for (let gy = 0; gy < gh; gy += 1) for (let gx = 0; gx < gw; gx += 1) {
      let s = 0, n = 0;
      for (let y = Math.floor((gy * H) / gh); y < Math.floor(((gy + 1) * H) / gh); y += 1) {
        for (let x = Math.floor((gx * W) / gw); x < Math.floor(((gx + 1) * W) / gw); x += 1) { s += mask[y * W + x]; n += 1; }
      }
      bytes[gy * gw + gx] = Math.round((255 * s) / n);
    }
    let covered = 0;
    for (const v of mask) covered += v;
    const subject: Subject = {
      grid: { w: gw, h: gh, data: btoa(String.fromCharCode(...bytes)) }, weights: mask, box: { x: 0.39, y: 0.47, w: 0.22, h: 0.2 },
      confidence: 'high', method: 'focus-and-separation', coverage: covered / (W * H),
    };
    return { pixels, mask, subject };
  };
  const meanOf = (p: Uint8ClampedArray, mask: Float32Array, inside: boolean, rows = H) => {
    let s = 0, n = 0;
    for (let y = 0; y < rows; y += 1) for (let x = 0; x < W; x += 1) {
      const q = y * W + x, i = q * 4;
      if ((mask[q] > 0.5) !== inside) continue;
      s += 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2]; n += 1;
    }
    return s / n / 255;
  };
  const subjectLift = (r: AutoDevelopResult) => r.recipe.masks?.find((m) => m.id === 'auto-subject')?.edit.exposure ?? 0;

  // 1. The lift passes every check: it goes to the subject mask only, capped at 0.75 units, and the storm sky keeps its brightness.
  const lit = stormBird(80, [60, 60, 58]);
  assert.equal(readMood(lit.pixels, W, H, lit.mask, 0).cue, 'storm-sky');
  const kept = autoDevelop({ rgba: lit.pixels, width: W, height: H, iso: 400, subject: lit.subject });
  assert.equal(kept.verdict, 'improved', JSON.stringify(kept.recipe));
  assert.ok(!(kept.recipe.exposure > 0), `no global lift: ${JSON.stringify(kept.recipe)}`);
  assert.ok(subjectLift(kept) > 0 && subjectLift(kept) <= 0.75, `subject lift ${subjectLift(kept)}`);
  assert.equal(subjectLift(kept), 0.75, 'a subject this dim gets the full local lift');
  const after = renderRecipePreview(lit.pixels, W, H, kept.recipe);
  assert.ok(meanOf(after, lit.mask, true) > meanOf(lit.pixels, lit.mask, true) + 0.02, `the subject is brighter: ${meanOf(lit.pixels, lit.mask, true)} to ${meanOf(after, lit.mask, true)}, ${JSON.stringify(kept.recipe.masks?.[0]?.edit)} ${kept.recipe.highlights}`);
  assert.ok(meanOf(after, lit.mask, false, Math.floor(H * 0.5)) <= meanOf(lit.pixels, lit.mask, false, Math.floor(H * 0.5)) + 0.005, 'the storm sky is not lifted');
  assertExportable(kept);

  // A dimmer subject: the checks accept only a gentler lift, still local and still under the cap.
  const dimmer = stormBird(60, [60, 60, 58]);
  const gentle = autoDevelop({ rgba: dimmer.pixels, width: W, height: H, iso: 400, subject: dimmer.subject });
  assert.ok(!(gentle.recipe.exposure > 0), JSON.stringify(gentle.recipe));
  assert.ok(subjectLift(gentle) > 0 && subjectLift(gentle) < 0.75, `gentler subject lift ${subjectLift(gentle)}`);

  // 2. The checks reject the edit (on a green foreground the black point pushes colours too far): the frame is left as
  // shot with the honest reason, no mask and no lift, never a silent change.
  const green = stormBird(70, [20, 45, 18]);
  assert.equal(readMood(green.pixels, W, H, green.mask, 0).cue, 'storm-sky');
  const refused = autoDevelop({ rgba: green.pixels, width: W, height: H, iso: 400, subject: green.subject });
  assert.equal(refused.verdict, 'left-as-shot');
  assert.equal(refused.reason, 'reasonColourShift');
  assert.equal(refused.recipe.masks, undefined);
  assert.ok(!(refused.recipe.exposure > 0));
  for (const [k, v] of Object.entries(refused.recipe)) assert.deepEqual(v, DEFAULT_EDIT[k as keyof PhotoEdit], `${k} left as shot`);
});

// Owner, 1 Dec 2026: "my dipper Auto edit has highlights blown". A small dark bird with a white, textured chest on a dark
// stream: the lift and its shoulder left the chest just under pure white, so no pure-white count saw it wash out.
function dipperFrame(): { rgba: Uint8ClampedArray; width: number; height: number; chest: Uint8Array } {
  const width = 640, height = 427;
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const rgba = new Uint8ClampedArray(width * height * 4), chest = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    let r = 45 + 20 * Math.sin(x / 25) + rnd() * 18, g = 55 + 15 * Math.sin(y / 15) + rnd() * 18, b = 50 + rnd() * 18;
    const dx = (x - width * 0.5) / (width * 0.08), dy = (y - height * 0.5) / (height * 0.1);
    if (dx * dx + dy * dy < 1) {
      r = 40 + rnd() * 14; g = 30 + rnd() * 10; b = 24 + rnd() * 8;
      const cx = (x - width * 0.44) / (width * 0.03), cy = (y - height * 0.47) / (height * 0.055);
      if (cx * cx + cy * cy < 1) {
        const v = 215 + rnd() * 30 + 10 * Math.sin(y / 2);
        r = v; g = v; b = v - 2; chest[y * width + x] = 1;
        if (rnd() < 0.08) r = g = b = 255; // a little already clipped, as the camera preview showed
      }
    }
    rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
  }
  return { rgba, width, height, chest };
}

test('a dark bird with a white chest is lifted without washing the chest out (dipper)', () => {
  const { rgba, width, height, chest } = dipperFrame();
  const washed = (data: Uint8ClampedArray) => {
    let n = 0, white = 0;
    for (let p = 0; p < chest.length; p += 1) if (chest[p]) { n += 1; if (Math.min(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]) >= 250) white += 1; }
    return white / n;
  };
  const result = autoDevelop({ rgba, width, height, iso: 400, subject: null });
  const after = renderRecipePreview(rgba, width, height, result.recipe);
  assert.ok((result.recipe.exposure ?? 0) > 0, 'the dark bird is still lifted');
  assert.ok(washed(after) <= washed(rgba) + 0.03, `chest near-white ${(washed(rgba) * 100).toFixed(1)}% → ${(washed(after) * 100).toFixed(1)}%`);
});
