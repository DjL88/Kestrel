import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LANGUAGES } from '../../../core/locale';
import { cameraDetails } from './cameraDetails';
import { v3Area, v3TextFor } from './index';
import { keywords } from './keywords';

const fullLanguages = LANGUAGES.filter(({ code }) => !code.includes('-'));
const words = { ...cameraDetails, ...keywords };
const placeholders = (text: string) => [...text.matchAll(/\{([\w]+)\}/g)].map((m) => m[1]).sort();

test('keywords, collections, photo evidence and edit summary are covered in every full language', () => {
  for (const { code } of fullLanguages) {
    const translations = v3Area.translations[code] as Record<string, string>;
    const actual = v3TextFor(code);
    for (const [name, english] of Object.entries(words)) {
      const key = name as keyof typeof words;
      const text = translations[key];
      assert.ok(text?.trim(), `${code}: ${key} has no translation`);
      assert.equal(actual[key], text, `${code}: ${key} falls back in the app`);
      assert.deepEqual(placeholders(text), placeholders(english), `${code}: ${key} placeholders`);
    }
    assert.match(actual.tipKeywords, /\s>\s/);
    assert.match(actual.tipKeywords, /\bkeyword:[\p{L}]+/u);
    assert.match(actual.tipCollectionShow, /\bin:"\{name\}"/);
  }
});

test('Canadian French inherits the translated keywords and edit summary', () => {
  const fr = v3TextFor('fr');
  const ca = v3TextFor('fr-CA');
  assert.equal(ca.keywordsLabel, fr.keywordsLabel);
  assert.equal(ca.shareEditReceipt, fr.shareEditReceipt);
  assert.notEqual(ca.shareEditReceipt, cameraDetails.shareEditReceipt);
});

test('French keeps the short keyword prompt and plain labels for photo evidence and edit summaries', () => {
  const fr = v3TextFor('fr');
  assert.equal(fr.keywordsPlaceholder, 'Ajouter des mots-clés');
  assert.equal(fr.evPictureFile, 'Source : fichier image');
  assert.equal(fr.shareEditReceipt, 'Enregistrer le résumé des retouches');
});
