import assert from 'node:assert/strict';
import test from 'node:test';
import { isRecipePredictorModel, predictRecipe, type RecipePredictorModel } from './recipePredictor';

// A synthetic model: nothing here comes from the owner's photos.
const model: RecipePredictorModel = {
  version: 1,
  features: ['l_p50', 'log2_iso'],
  mean: [0.4, 10],
  scale: [0.2, 2],
  clipZ: 4,
  sliders: {
    exposure: { intercept: 0.2, coef: [-0.5, 0.1], stumps: [{ f: 1, t: 0.5, lo: 0, hi: 0.3 }], min: -1, max: 2 },
    tint: { intercept: -0.1, coef: [0, 0], stumps: [], min: -0.3, max: 0.1 },
  },
};

test('a valid model passes the shape check; malformed ones do not', () => {
  assert.equal(isRecipePredictorModel(model), true);
  assert.equal(isRecipePredictorModel(null), false);
  assert.equal(isRecipePredictorModel({ ...model, version: 2 }), false);
  assert.equal(isRecipePredictorModel({ ...model, scale: [0.2, 0] }), false);
  assert.equal(isRecipePredictorModel({ ...model, sliders: { exposure: { ...model.sliders.exposure, coef: [1] } } }), false);
  assert.equal(isRecipePredictorModel({ ...model, sliders: { sparkle: model.sliders.exposure } }), false);
});

test('a dark, high-ISO frame is lifted by the line and the step', () => {
  const r = predictRecipe(model, { l_p50: 0.2, log2_iso: 12 });
  assert.equal(r.kind, 'predicted');
  if (r.kind !== 'predicted') return;
  // z = (-1, 1): 0.2 + 0.5 + 0.1 + step(z1 = 1 > 0.5 -> 0.3) = 1.1
  assert.ok(Math.abs((r.values.exposure ?? 0) - 1.1) < 1e-9);
  assert.equal(r.values.tint, -0.1);
  assert.equal(r.values.warmth, undefined);
});

test('values never leave the owner\'s own range, and extreme inputs are clipped first', () => {
  const r = predictRecipe(model, { l_p50: -50, log2_iso: 99 });
  assert.equal(r.kind, 'predicted');
  if (r.kind !== 'predicted') return;
  assert.equal(r.values.exposure, 2);
});

test('strength scales toward zero; out-of-range strength is clamped', () => {
  const a = predictRecipe(model, { l_p50: 0.4, log2_iso: 10 }, 0.5);
  const b = predictRecipe(model, { l_p50: 0.4, log2_iso: 10 }, 7);
  assert.equal(a.kind === 'predicted' && a.values.exposure, 0.1);
  assert.equal(b.kind === 'predicted' && b.values.exposure, 0.2);
});

test('a missing or non-finite measurement is "unknown", never a guess', () => {
  assert.deepEqual(predictRecipe(model, { l_p50: 0.4 }), { kind: 'unknown', reason: 'Missing measurement: log2_iso' });
  assert.equal(predictRecipe(model, { l_p50: Number.NaN, log2_iso: 10 }).kind, 'unknown');
});
