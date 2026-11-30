import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edit } from './edit';
import { editDrafts } from './editDrafts';
import { v3TextFor } from './index';

const holes = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

test('Edit words: every language drafts every key, keeps every {placeholder} and never leaves one empty', () => {
  for (const [code, words] of Object.entries(editDrafts)) {
    for (const [key, source] of Object.entries(edit)) {
      const draft = (words as Record<string, string>)[key];
      assert.ok(typeof draft === 'string' && draft.trim().length > 0, `${code}.${key} is missing or empty`);
      assert.equal(holes(draft), holes(source), `${code}.${key} keeps the placeholders of "${source}"`);
    }
  }
});

test('Edit words: the language files use the drafts (no English shipped for a new key), and "eye" is never claimed', () => {
  const fr = v3TextFor('fr') as unknown as Record<string, string>;
  assert.equal(fr.tabMasks, editDrafts.fr.tabMasks);
  assert.notEqual(fr.autoTurnAllOff, edit.autoTurnAllOff);
  for (const text of Object.values(edit)) assert.ok(!/\beyes?\b/i.test(text), `British English never says "eye": ${text}`);
});
