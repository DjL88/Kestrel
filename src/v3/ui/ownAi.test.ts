import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AI_REVIEW_CONSENT_VERSION } from '../../core/aiReview';
import { AiReviewError, consentFor, type AiProviderSettings } from '../../providers/aiProviders';
import { aiErrorWords, previewAgreed, v3AiSettings } from './ownAi';

const local: AiProviderSettings = { kind: 'openai', key: '', model: 'llava', baseUrl: 'http://localhost:11434/v1', consent: null };

test('V3 offers the person’s own providers only, never InFlight’s invite-only helper', () => {
  assert.equal(v3AiSettings(null), null);
  assert.equal(v3AiSettings({ ...local, kind: 'inflight' }), null);
  assert.deepEqual(v3AiSettings(local), local);
});

test('sending a preview is agreed only for exactly this destination; a changed address needs a fresh agreement', () => {
  assert.equal(previewAgreed(local), false, 'off by default');
  const agreed = { ...local, consent: consentFor(AI_REVIEW_CONSENT_VERSION, local) };
  assert.equal(previewAgreed(agreed), true);
  assert.equal(previewAgreed({ ...agreed, baseUrl: 'http://localhost:1234/v1' }), false);
  assert.equal(previewAgreed({ ...agreed, kind: 'anthropic' }), false);
});

test('a failure is said in plain words, never as code', () => {
  assert.match(aiErrorWords(new AiReviewError('key')), /key/i);
  assert.match(aiErrorWords(new AiReviewError('offline')), /offline/i);
  assert.equal(aiErrorWords(new Error('boom')), aiErrorWords(new AiReviewError('other')));
});

test('a suggestion becomes a bounded patch: nine sliders only, one small step, inside V3’s ranges', async () => {
  const { DEFAULT_EDIT } = await import('../../core/photoEdits');
  const { secondOpinionPatch, secondOpinionLines } = await import('./ownAi');
  const recipe = { ...DEFAULT_EDIT, exposure: 0.4, colour: -1.4, warmth: 0.95 };
  const patch = secondOpinionPatch(recipe, {
    exposure: 2, warmth: 2, colour: -2, contrast: -0.1, shadows: 0.01,
    // Not on the list: never applied, however the answer is shaped.
    clarity: 1, denoise: 2, texture: -1,
  } as never);
  assert.deepEqual(Object.keys(patch).sort(), ['colour', 'contrast', 'exposure', 'warmth']);
  assert.equal(patch.exposure, 0.6, 'exposure moves at most 0.2');
  assert.equal(patch.warmth, 1, 'warmth stays inside V3’s ±1');
  assert.equal(patch.colour, -1.5, 'Saturation never reaches -2 (black and white)');
  assert.equal(patch.contrast, -0.1);
  assert.deepEqual(secondOpinionLines(recipe, patch), ['Exposure: +0.20', 'Warmth: +0.05', 'Colour: −0.10', 'Contrast: −0.10']);
  assert.deepEqual(secondOpinionPatch(recipe, {}), {}, 'nothing to change');
});
