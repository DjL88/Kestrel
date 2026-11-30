import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareFinish } from './shareFinish';
import { draftLines, SHARE_FINISH_DRAFT_TEXT, shareFinishDrafts } from './shareFinishDrafts';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const keys = Object.keys(shareFinish) as (keyof typeof shareFinish)[];

test('Share round 2 drafts: every language has exactly one line per key (a missing line would shift every word after it)', () => {
  for (const [code, text] of Object.entries(SHARE_FINISH_DRAFT_TEXT)) {
    assert.equal(draftLines(text).length, keys.length, `${code} has ${draftLines(text).length} lines for ${keys.length} keys`);
  }
});

test('Share round 2 drafts keep the British English placeholders, key by key', () => {
  for (const [code, words] of Object.entries(shareFinishDrafts)) {
    for (const key of keys) {
      assert.equal(placeholders(words[key]), placeholders(shareFinish[key]), `${code}.${key}: "${words[key]}"`);
    }
  }
});

test('Share round 2 drafts cover all 14 full languages', () => {
  assert.deepEqual(Object.keys(shareFinishDrafts).sort(), ['cy', 'da', 'de', 'es', 'fi', 'fr', 'ga', 'gd', 'is', 'it', 'nb', 'nl', 'pt', 'sv']);
});
