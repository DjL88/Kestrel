import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSubjectMask, type Mask, type SubjectGrid } from '../../core/maskTypes';
import { AUTO_SUBJECT_MASK_IDS, autoSubjectGridOf, usesAutoSubject, withAutoSubjectGrid } from './helpers';

const grid = (fill: number): SubjectGrid => ({ w: 4, h: 4, data: Buffer.from(new Uint8Array(16).fill(fill)).toString('base64') });
const classical = grid(100), outline = grid(250);
const auto = (id: string, extra: Partial<Mask> = {}): Mask => ({ ...createSubjectMask(id, classical, 'k', 'high'), edit: { exposure: 0.3 }, ...extra } as Mask);

test('the late subject outline redraws Auto\'s subject masks, keeping their own edits, invert and feather', () => {
  const recipe = { masks: [auto('auto-subject'), auto('auto-denoise-background', { invert: true, feather: 0.8 }), auto('auto-denoise')] };
  assert.ok(usesAutoSubject(recipe));
  assert.equal(autoSubjectGridOf(recipe), classical.data);
  const next = withAutoSubjectGrid(recipe, outline, 'medium');
  assert.equal(autoSubjectGridOf(next), outline.data);
  for (const mask of next.masks!) {
    assert.ok(mask.kind === 'subject' && mask.grid.data === outline.data && mask.confidence === 'medium');
    assert.deepEqual(mask.edit, { exposure: 0.3 });
  }
  const back = next.masks!.find((m) => m.id === 'auto-denoise-background')!;
  assert.equal(back.invert, true);
  assert.equal(back.feather, 0.8);
  assert.equal(autoSubjectGridOf(recipe), classical.data, 'the old recipe is not changed (Undo goes back to it)');
});

test('a mask of the person\'s own, and an Auto mask painted on by hand, are never replaced', () => {
  const own: Mask = { ...createSubjectMask('v3-area-1', classical, 'k', 'high'), drawnBy: 'built-in' };
  const painted = auto('auto-subject', { strokes: [{ radius: 0.05, erase: false, points: [0.5, 0.5] }] } as Partial<Mask>);
  const recipe = { masks: [own, painted] };
  const next = withAutoSubjectGrid(recipe, outline, 'high');
  assert.equal(next, recipe, 'nothing to swap: the same recipe');
  assert.equal(usesAutoSubject({ masks: [own] }), false);
});

test('no Auto subject masks: the picture does not use the subject, nothing changes', () => {
  assert.equal(usesAutoSubject({}), false);
  assert.equal(usesAutoSubject(null), false);
  assert.equal(autoSubjectGridOf({ masks: [] }), null);
  const empty = {};
  assert.equal(withAutoSubjectGrid(empty, outline, 'high'), empty);
  // Auto's "Subject stands out" background mask follows a better outline too, like its other subject masks.
  assert.deepEqual([...AUTO_SUBJECT_MASK_IDS].sort(), ['auto-denoise', 'auto-denoise-background', 'auto-separation', 'auto-subject']);
});
