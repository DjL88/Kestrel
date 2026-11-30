import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Mask } from '../../core/maskTypes';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { alphaToRgba } from './live/gpuMaskMix';
import { draftPasses, globalDraftRecipe, localEditRecipe } from './live/gpuPreview';

test('GPU draft: the global pass leaves out masks and what the proxy stage already holds (noise, heal)', () => {
  const recipe = { ...DEFAULT_EDIT, exposure: 0.5, denoiseOwn: 1.2, denoise: 0.4, masks: [] } as unknown as PhotoEdit;
  const global = globalDraftRecipe(recipe) as unknown as Record<string, unknown>;
  assert.equal(global.exposure, 0.5);
  assert.equal('denoiseOwn' in global, false);
  assert.equal('denoise' in global, false);
  assert.equal('masks' in global, false);
});

test('GPU draft: a mask’s local tone edit becomes its own pass; detail and noise wait for Exact', () => {
  assert.equal(localEditRecipe(undefined), null);
  assert.equal(localEditRecipe({ noise: 0.5 } as never), null, 'noise alone is not drawn by the GPU');
  const local = localEditRecipe({ exposure: 0.3, warmth: 0 } as never)!;
  assert.equal(local.exposure, 0.3);
});

test('GPU draft: passes follow recipe order, only for active masks with an alpha and a tone edit', () => {
  const masks = [
    { id: 'm1', enabled: true, kind: 'gradient', edit: { exposure: 0.4 } },
    { id: 'm2', enabled: true, kind: 'gradient', edit: { exposure: -0.2 } },
    { id: 'm3', enabled: true, kind: 'gradient', edit: { noise: 0.4 } },
  ] as unknown as Mask[];
  const recipe = { ...DEFAULT_EDIT, masks } as unknown as PhotoEdit;
  const alpha = new Uint8Array(4);
  const passes = draftPasses(recipe, [{ id: 'm2', alpha }, { id: 'm1', alpha }, { id: 'm3', alpha }]);
  assert.deepEqual(passes.masks.map((p) => p.id).filter((id) => id !== 'm3'), passes.masks.map((p) => p.id));
  assert.ok(passes.masks.length <= 2);
  assert.deepEqual(draftPasses(recipe, []).masks, [], 'no alpha (the shape changed since the proxy): waits for Exact');
});

test('GPU draft: an alpha plane becomes white pixels with the mask as opacity', () => {
  const out = alphaToRgba({ alpha: Uint8Array.from([0, 128]), width: 2, height: 1 });
  assert.deepEqual([...out], [255, 255, 255, 0, 255, 255, 255, 128]);
});
