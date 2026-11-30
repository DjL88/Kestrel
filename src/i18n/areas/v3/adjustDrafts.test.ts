import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjust } from './adjust';
import { adjustDrafts } from './adjustDrafts';
import { v3TextFor } from './index';

const holes = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

test('Adjust words: every language drafts every key, keeps every {placeholder} and never leaves one empty', () => {
  assert.equal(Object.keys(adjustDrafts).length, 14);
  for (const [code, words] of Object.entries(adjustDrafts)) {
    assert.deepEqual(Object.keys(words).sort(), Object.keys(adjust).sort(), `${code} has exactly the Adjust keys`);
    for (const [key, source] of Object.entries(adjust)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
});

test('Adjust words: the language files use the drafts, labels stay short, tooltips at most 12 words, no "eye"', () => {
  const de = v3TextFor('de') as unknown as Record<string, string>;
  assert.equal(de.maskAreas, adjustDrafts.de.maskAreas);
  assert.notEqual(de.adjBackToAuto, adjust.adjBackToAuto);
  for (const [key, text] of Object.entries(adjust)) {
    assert.ok(!/\beyes?\b/i.test(text), `never claims an eye: ${text}`);
    if (key.startsWith('tip')) assert.ok(text.split(/\s+/).length <= 12, `${key} is at most 12 words`);
  }
});
