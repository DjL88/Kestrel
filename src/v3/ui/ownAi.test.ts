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
