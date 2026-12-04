import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { editReceiptName, editReceiptText, recipeLines } from './editReceipt';

describe('edit receipt', () => {
  it('lists non-default recipe values in a stable order', () => {
    assert.deepEqual(recipeLines({ light: { exposure: 0.5, contrast: 0 }, crop: null, tags: ['a', 'b'], b: true }) ,[
      'b: true', 'light.exposure: 0.5', 'tags: a, b',
    ]);
  });
  it('says no generated pixels and never claims a RAW decode it did not make', () => {
    const text = editReceiptText({ photoName: 'IMG_1.NEF', recipe: null, format: 'jpeg', picture: 'embedded-preview', savedAt: new Date(0) });
    assert.ok(text.includes('No generated pixels'));
    assert.ok(text.includes('embedded preview'));
    assert.ok(!text.includes('RAW decoded'));
    assert.ok(text.includes('None (saved as shot)'));
  });
  it('names the receipt beside the photo, never as the original', () => {
    assert.equal(editReceiptName('IMG_1.NEF'), 'IMG_1 edit receipt.txt');
    assert.notEqual(editReceiptName('IMG_1.NEF'), 'IMG_1.NEF');
  });
});
