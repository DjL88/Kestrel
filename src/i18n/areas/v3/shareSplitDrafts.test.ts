import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareSplit } from './shareSplit';
import { shareSplitDrafts } from './shareSplitDrafts';
import { v3TextFor } from './index';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

test('Grid split and watermark words: all 14 full languages draft every key with the same {placeholders}', () => {
  assert.deepEqual(Object.keys(shareSplitDrafts).sort(), ['cy', 'da', 'de', 'es', 'fi', 'fr', 'ga', 'gd', 'is', 'it', 'nb', 'nl', 'pt', 'sv']);
  for (const [code, words] of Object.entries(shareSplitDrafts)) {
    for (const key of Object.keys(shareSplit) as (keyof typeof shareSplit)[]) {
      assert.ok(words[key]?.trim(), `${code}.${key} is missing`);
      assert.equal(placeholders(words[key]), placeholders(shareSplit[key]), `${code}.${key}: "${words[key]}"`);
    }
  }
});

test('the drafts reach the app in each language, and English variants fall back to the British words', () => {
  assert.equal(v3TextFor('fr').shareMarkOn, shareSplitDrafts.fr.shareMarkOn);
  assert.equal(v3TextFor('cy').gridRows, shareSplitDrafts.cy.gridRows);
  assert.equal(v3TextFor('en-GB').willSaveJpegs, shareSplit.willSaveJpegs);
  assert.equal(v3TextFor('en-US').gridCols, shareSplit.gridCols);
});
