import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareOverlay } from './shareOverlay';
import { draftLines } from './shareFinishDrafts';
import { SHARE_OVERLAY_DRAFT_TEXT, shareOverlayDrafts } from './shareOverlayDrafts';
import { v3TextFor } from './index';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const keys = Object.keys(shareOverlay) as (keyof typeof shareOverlay)[];

test('Share overlay drafts: every language has exactly one line per key', () => {
  for (const [code, text] of Object.entries(SHARE_OVERLAY_DRAFT_TEXT)) {
    assert.equal(draftLines(text).length, keys.length, `${code} has ${draftLines(text).length} lines for ${keys.length} keys`);
  }
});

test('Share overlay drafts keep the British English placeholders, key by key', () => {
  for (const [code, words] of Object.entries(shareOverlayDrafts)) {
    for (const key of keys) assert.equal(placeholders(words[key]), placeholders(shareOverlay[key]), `${code}.${key}: "${words[key]}"`);
  }
});

test('Share overlay drafts cover all 14 full languages, and reach the V3 words', () => {
  assert.deepEqual(Object.keys(shareOverlayDrafts).sort(), ['cy', 'da', 'de', 'es', 'fi', 'fr', 'ga', 'gd', 'is', 'it', 'nb', 'nl', 'pt', 'sv']);
  assert.equal(v3TextFor('de').partMark, 'Wasserzeichen');
  assert.equal(v3TextFor('en-US').lineCentre, 'Center');
  assert.equal(v3TextFor('en-GB').lineCentre, 'Centre');
});
