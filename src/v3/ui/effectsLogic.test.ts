import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validGrade } from '../../core/colourGrade';
import { validGrain, validVignette } from '../../core/finishing';
import type { PhotoEdit } from '../../core/photoEdits';
import { V3_LAYER_GROUPS, V3_LAYER_KEYS, layerRange, setLayerValue, ovalLayer } from '../../core/v3Masks';
import { MASK_EDIT_KEYS } from '../../core/maskTypes';
import { MASK_SLIDERS } from '../../v2/engineClient/maskOps';
import {
  effectPatch, effectValues, effectsChanged, gradeChanged, gradeOf, gradePatch, hueFamily, NEUTRAL_GRADE, noVignettePatch, withGradeValue, withPatch,
} from './effectsLogic';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const base: PhotoEdit = { exposure: 0.5, warmth: 0.1, colour: 0 };

test('Colour grading: a hue chosen with no strength starts at 25, the patch is V2\'s mapping, and none leaves no field', () => {
  assert.deepEqual(gradeOf(base), NEUTRAL_GRADE);
  const warm = withGradeValue(NEUTRAL_GRADE, 'highlights', 'hue', 30);
  assert.deepEqual(warm.highlights, { hue: 30, amount: 25 });
  const patch = gradePatch(base, warm);
  assert.ok(validGrade(patch.grade));
  assert.deepEqual(patch.grade!.highlights, [30, 0.25]);
  assert.deepEqual(patch.grade!.shadows, [0, 0]);
  const graded = withPatch(base, patch);
  assert.equal(gradeChanged(graded), true);
  assert.deepEqual(gradeOf(graded).highlights, { hue: 30, amount: 25 });
  // Strength back to 0: V2 keeps the chosen hue (picking the colour first is not lost) but it changes nothing.
  const none = gradePatch(graded, withGradeValue(gradeOf(graded), 'highlights', 'amount', 0));
  assert.deepEqual(none.grade!.highlights, [30, 0]);
  assert.equal(gradeChanged(withPatch(graded, none)), false);
  // Reset grading: the field goes (the engine deletes an undefined patch value).
  const reset = gradePatch(graded, undefined);
  assert.ok('grade' in reset);
  assert.equal(reset.grade, undefined);
  assert.equal(gradePatch(base, NEUTRAL_GRADE).grade, undefined, 'all zero is stored as no grade');
  // Only the grade is touched: exposure and warmth are never in the patch.
  assert.deepEqual(Object.keys(patch), ['grade']);
});

test('Colour grading: a hue is always named in words (V2\'s families, now shared from core)', () => {
  assert.equal(hueFamily(0), 'red');
  assert.equal(hueFamily(24), 'orange');
  assert.equal(hueFamily(200), 'aqua');
  assert.equal(hueFamily(230), 'blue');
  assert.equal(hueFamily(359), 'red');
});

test('Effects: V2\'s scale and defaults; shape is kept with the vignette; off stores no field', () => {
  assert.deepEqual(effectValues(base), { dehaze: 0, vignette: 0, vignetteSize: 50, vignetteFeather: 50, grain: 0, grainSize: 25, grainRoughness: 0, glow: 0, glowSize: 40, zoomBurst: 0 });
  assert.deepEqual(effectPatch(base, "zoomBurst", 60), { zoomBurst: { amount: 0.6 } });
  assert.deepEqual(effectPatch(base, "zoomBurst", 0), { zoomBurst: undefined });
  const hazy = effectPatch(base, 'dehaze', 40);
  assert.deepEqual(Object.keys(hazy).sort(), ['dehaze', 'grain', 'vignette']);
  assert.equal(hazy.dehaze, 0.4);
  assert.equal(hazy.vignette, undefined);

  let edit = withPatch(base, effectPatch(base, 'vignette', -30));
  assert.ok(validVignette(edit.vignette));
  assert.equal(edit.vignette!.amount, -0.3);
  assert.equal(edit.vignette!.size, 0.5);
  edit = withPatch(edit, effectPatch(edit, 'vignetteSize', 70));
  assert.equal(edit.vignette!.size, 0.7);
  assert.equal(effectValues(edit).vignetteSize, 70);
  assert.equal(effectsChanged(edit), true);
  edit = withPatch(edit, noVignettePatch());
  assert.equal(edit.vignette, undefined);
  assert.equal(effectsChanged(edit), false);

  edit = withPatch(base, effectPatch(base, 'grain', 20));
  assert.ok(validGrain(edit.grain));
  assert.deepEqual(edit.grain, { amount: 0.2, size: 0.25 });
  edit = withPatch(edit, effectPatch(edit, 'grainRoughness', 60));
  assert.deepEqual(edit.grain, { amount: 0.2, size: 0.25, roughness: 0.6 });
  edit = withPatch(edit, effectPatch(edit, 'grain', 0));
  assert.equal(edit.grain, undefined);
  // Out-of-range values are clamped by V2's mapping, never stored as given.
  assert.equal(withPatch(base, effectPatch(base, 'dehaze', 400)).dehaze, 1);
});

test('More lists Colour grading and Effects after the mixer, and says "Changed" when the photo has them', () => {
  // p6bTools.tsx pulls in CSS, so its list is read as text here; the browser spec opens both tools.
  const list = readFileSync(join(here, 'tools', 'p6bTools.tsx'), 'utf8');
  const ids = [...list.matchAll(/\{ id: '(\w+)', label:/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['styles', 'curve', 'mixer', 'grade', 'effects', 'heal', 'detail', 'copy']);
  assert.match(list, /if \(gradeChanged\(recipe\)\) out\.add\('grade'\);/);
  assert.match(list, /if \(effectsChanged\(recipe\)\) out\.add\('effects'\);/);
  assert.equal(gradeChanged(base) || effectsChanged(base), false);
  const graded = withPatch(base, gradePatch(base, withGradeValue(NEUTRAL_GRADE, 'shadows', 'hue', 220)));
  assert.equal(gradeChanged(graded), true);
  assert.equal(effectsChanged(withPatch(graded, effectPatch(graded, 'grain', 10))), true);
  // A hue with no strength is kept but changes nothing, so it is not "Changed".
  assert.equal(gradeChanged(withPatch(base, { grade: { shadows: [220, 0], midtones: [0, 0], highlights: [0, 0], balance: 0 } })), false);
});

test('Masks: every one of V2\'s eight area sliders (Grain denoise too) plus V3\'s own, 13 in three groups, each kept inside its range', () => {
  assert.equal(V3_LAYER_KEYS.length, 13);
  for (const slider of MASK_SLIDERS) assert.ok((V3_LAYER_KEYS as readonly string[]).includes(slider.key), `V2's "${slider.label}" (${slider.key}) is in V3`);
  assert.deepEqual(V3_LAYER_GROUPS.map((group) => group.id), ['light', 'colour', 'detail']);
  for (const key of V3_LAYER_KEYS) assert.ok((MASK_EDIT_KEYS as readonly string[]).includes(key), `${key} is a mask key the renderer reads`);
  const built = ovalLayer('o', { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2 });
  assert.ok(built.ok);
  if (!built.ok) return;
  let masks = [built.mask];
  masks = setLayerValue(masks, 'o', 'highlights', -0.8);
  masks = setLayerValue(masks, 'o', 'colour', -2);
  masks = setLayerValue(masks, 'o', 'sharpen', -1);
  masks = setLayerValue(masks, 'o', 'clarity', 3);
  assert.equal(masks[0].edit.highlights, -0.8);
  assert.equal(masks[0].edit.colour, -1.5, 'Saturation stops short of black and white');
  assert.equal(masks[0].edit.sharpen, undefined, 'Sharpen only adds');
  assert.equal(masks[0].edit.clarity, 2);
  assert.deepEqual(layerRange('denoise'), [0, 2]);
  assert.deepEqual(layerRange('denoiseLuminance'), [0, 2]);
  masks = setLayerValue(masks, 'o', 'denoiseLuminance', 1.2);
  masks = setLayerValue(masks, 'o', 'denoise', -1);
  assert.equal(masks[0].edit.denoiseLuminance, 1.2, 'Grain noise is set on the area');
  assert.equal(masks[0].edit.denoise, undefined, 'Colour noise only adds');
  masks = setLayerValue(masks, 'o', 'denoiseLuminance', 0);
  assert.equal('denoiseLuminance' in masks[0].edit, false, '0 removes the key');
});

test('Effects sends no GPU draft while the GPU pass cannot draw dehaze, vignette or grain', () => {
  // A draft drawn without these would show the photo with none of them (an existing vignette would vanish mid-drag).
  const gpu = readFileSync(join(here, '..', '..', 'providers', 'webglEdit.ts'), 'utf8') + readFileSync(join(here, 'live', 'gpuPreview.ts'), 'utf8');
  assert.doesNotMatch(gpu, /dehaze|vignette|grain/i, 'the GPU pass has learnt these: let Effects draft again and drop this test');
  const tool = readFileSync(join(here, 'tools', 'EffectsTool.tsx'), 'utf8');
  assert.match(tool, /onDraft=\{noDraft\}/, 'Effects sliders do not draft');
  assert.doesNotMatch(tool, /withPatch/, 'no recipe draft is built');
  assert.match(tool, /T\.fxOnRelease/, 'the tool says the photo updates on release');
});
