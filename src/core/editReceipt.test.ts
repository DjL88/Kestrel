import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { editReceiptName, editReceiptText, recipeLines, type EditReceiptInput, type EditReceiptWords } from './editReceipt';

const input: EditReceiptInput = { photoName: 'IMG_1.NEF', recipe: null, formats: ['JPEG'], picture: 'embedded-preview', savedAt: new Date(0) };
const french: EditReceiptWords = {
  title: 'InFlight · Résumé des retouches',
  photo: 'Photo', saved: 'Enregistré', formats: 'Types de fichier', source: 'Source de la photo',
  picture: { 'raw-decoded': 'RAW développé', 'embedded-preview': 'Aperçu du boîtier, pas le RAW', 'picture-file': 'Fichier image', unknown: 'Inconnue' },
  promise: 'Aucune retouche générative. Original intact.',
  changes: 'Réglages', technical: 'Paramètres techniques', none: 'Aucun réglage indiqué.',
  sliders: new Map([['exposure', 'Exposition'], ['contrast', 'Contraste']]),
  number: (n) => new Intl.NumberFormat('fr', { maximumFractionDigits: 3 }).format(n),
};

describe('edit summary', () => {
  it('lists non-default recipe values in a stable order', () => {
    assert.deepEqual(recipeLines({ light: { exposure: 0.5, contrast: 0 }, crop: null, tags: ['a', 'b'], b: true }), [
      'b: true', 'light.exposure: 0.5', 'tags: a, b',
    ]);
  });
  it('uses the supplied language and does not claim a RAW decode when using a preview', () => {
    const text = editReceiptText(input, french);
    assert.match(text, /^InFlight · Résumé des retouches\nPhoto: IMG_1\.NEF\nEnregistré: 1970-01-01T00:00:00\.000Z/m);
    assert.match(text, /Source de la photo: Aperçu du boîtier, pas le RAW/);
    assert.match(text, /Aucune retouche générative\. Original intact\./);
    assert.match(text, /Aucun réglage indiqué\./);
    assert.doesNotMatch(text, /RAW développé|Paramètres techniques|Kestrel/);
  });
  it('shows familiar slider names and keeps other settings separately', () => {
    const text = editReceiptText({
      ...input, formats: ['TIFF 16 bits', 'JPEG'],
      recipe: { exposure: 0.75, contrast: 0, grain: { roughness: 0.3, size: 1 } },
    }, french);
    assert.match(text, /Types de fichier: TIFF 16 bits, JPEG/);
    assert.match(text, /Réglages\n  Exposition: 0,75\n\nParamètres techniques\n  grain\.roughness: 0\.3\n  grain\.size: 1/);
    assert.doesNotMatch(text, /contrast|exposure|Aucun réglage/);
  });
  it('names the receipt beside the photo, never as the original', () => {
    assert.equal(editReceiptName('IMG_1.NEF'), 'IMG_1 edit receipt.txt');
    assert.notEqual(editReceiptName('IMG_1.NEF'), 'IMG_1.NEF');
  });
});
