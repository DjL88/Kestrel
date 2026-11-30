import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareVideo } from './shareVideo';
import { draftLines, SHARE_VIDEO_DRAFT_TEXT, shareVideoDrafts } from './shareVideoDrafts';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const keys = Object.keys(shareVideo) as (keyof typeof shareVideo)[];

test('Share › Video drafts: every language has exactly one line per key (a missing line would shift every word after it)', () => {
  for (const [code, text] of Object.entries(SHARE_VIDEO_DRAFT_TEXT)) {
    assert.equal(draftLines(text).length, keys.length, `${code} has ${draftLines(text).length} lines for ${keys.length} keys`);
  }
});

test('Share › Video drafts keep the British English placeholders, key by key', () => {
  for (const [code, words] of Object.entries(shareVideoDrafts)) {
    for (const key of keys) {
      assert.equal(placeholders(words[key]), placeholders(shareVideo[key]), `${code}.${key}: "${words[key]}"`);
    }
  }
});

test('Share › Video drafts cover all 14 full languages', () => {
  assert.deepEqual(Object.keys(shareVideoDrafts).sort(), ['cy', 'da', 'de', 'es', 'fi', 'fr', 'ga', 'gd', 'is', 'it', 'nb', 'nl', 'pt', 'sv']);
});
