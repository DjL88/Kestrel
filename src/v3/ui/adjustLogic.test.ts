import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { DEFAULT_FRAMING } from '../../core/photoFraming';
import { gradientLayer, ovalLayer, rangeLayer, limitToBrightness } from '../../core/v3Masks';
import { createMask } from '../../core/maskTypes';
import { masksToJson, masksFromJson } from '../../core/v3Masks';
import { source } from '../../i18n/areas/v3/source';
import {
  addUserLayer, autoBase, autoValueOf, backToAutoPatch, calmAmount, editSignature, END_WORDS, groupChanged, HistoryLog, pressureFromFeel,
  ratioChoiceOf, ratioFor, selectionToGrid, sideWord, sliderAt, sliderKeyValue, turnFrame, uprightToStored, userLayers, walkDirection,
} from './adjustLogic';
import { ADJUST_GROUPS, ADJUST_SLIDERS } from './sliders';

const spec = (field: string) => ADJUST_SLIDERS.find((s) => s.field === field)!;

test('Adjust: 14 sliders in Light, Colour and Detail, each with words, a tooltip and end words', () => {
  assert.deepEqual(ADJUST_GROUPS.map((g) => g.id), ['light', 'colour', 'detail']);
  assert.deepEqual(ADJUST_GROUPS.map((g) => g.sliders.length), [6, 4, 4]);
  assert.equal(ADJUST_SLIDERS.length, 14);
  assert.equal(new Set(ADJUST_SLIDERS.map((s) => s.field)).size, 14);
  for (const s of ADJUST_SLIDERS) {
    assert.ok(s.label in source, `${s.label} has words`);
    for (const word of END_WORDS[s.field]) assert.ok(word in source, `${word} has words`);
    assert.ok(s.min < s.max && s.step > 0);
  }
  // Saturation must never reach -2, which photoEdits.ts reads as black and white.
  assert.ok(spec('colour').min > -2);
  assert.equal(spec('sharpen').min, 0);
});

test('Adjust: the export renders every Adjust field (no slider moves something the export ignores)', () => {
  const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'core', 'photoEdits.ts'), 'utf8');
  for (const s of ADJUST_SLIDERS) assert.match(text, new RegExp(`\\b${s.field}\\??:`), `${s.field} is a PhotoEdit field`);
});

test('Adjust: Auto value, Changed and Back to Auto follow Auto at the current strength and switches', () => {
  const auto: PhotoEdit = { ...DEFAULT_EDIT, exposure: 1, shadows: 0.5, warmth: 0.2 };
  const edit = { auto: { recipe: auto } as never, strength: 0.5, autoParts: [{ part: 'cast' as const, on: false }] };
  const base = autoBase(edit)!;
  assert.ok(Math.abs(autoValueOf(base, 'exposure') - 0.5) < 1e-6, 'strength halves Auto');
  assert.equal(autoValueOf(base, 'warmth'), 0, 'a part switched off gives 0');
  assert.equal(autoValueOf(base, 'texture'), 0, 'Auto did not touch texture');
  assert.equal(autoBase({ auto: null, strength: 1 }), null);
  const light = ADJUST_GROUPS[0].sliders;
  assert.equal(groupChanged(base, base, light), false);
  const moved = { ...base, contrast: 0.4 };
  assert.equal(groupChanged(moved, base, light), true);
  assert.equal(groupChanged(moved, base, ADJUST_GROUPS[1].sliders), false);
  const patch = backToAutoPatch(base, light) as Record<string, unknown>;
  assert.ok(Math.abs((patch.exposure as number) - 0.5) < 1e-6);
  assert.ok('contrast' in patch && patch.contrast === undefined, 'a field Auto did not set is removed');
  assert.deepEqual(Object.keys(patch).sort(), light.map((s) => s.field).sort());
});

test('Adjust keys: arrows step, Shift ×10, PgUp/PgDn ×10, Home min, End max, Backspace to Auto', () => {
  const s = spec('exposure');
  assert.equal(sliderKeyValue('ArrowRight', false, 0, s, 0.6), 0.05);
  assert.equal(sliderKeyValue('ArrowLeft', true, 0, s, 0.6), -0.5);
  assert.equal(sliderKeyValue('PageUp', false, 0, s, 0.6), 0.5);
  assert.equal(sliderKeyValue('Home', false, 1, s, 0.6), s.min);
  assert.equal(sliderKeyValue('End', false, 1, s, 0.6), s.max);
  assert.equal(sliderKeyValue('Backspace', false, 2, s, 0.6), 0.6);
  assert.equal(sliderKeyValue('Delete', false, 2, s, 0), 0);
  assert.equal(sliderKeyValue('ArrowRight', false, s.max, s, 0), s.max, 'never past the end');
  assert.equal(sliderKeyValue('a', false, 0, s, 0), null);
  assert.equal(sliderAt(s, 0.333), 0.35);
  assert.equal(sliderAt(s, 99), 5);
});

test('Calm readouts: none, a little, more, a lot, on the right side', () => {
  const s = spec('exposure');
  assert.equal(calmAmount(0, s), 'none');
  assert.equal(calmAmount(0.4, s), 'little');
  assert.equal(calmAmount(-2, s), 'more');
  assert.equal(calmAmount(4, s), 'lot');
  assert.equal(sideWord('exposure', 1), 'adjEndBrighter');
  assert.equal(sideWord('warmth', -0.2), 'adjEndCooler');
  assert.equal(sideWord('warmth', 0), null);
});

test('Frame: ratio chips follow the picture, 4:5 is always upright, turns reset the crop', () => {
  assert.equal(ratioFor('r45', 3000, 2000), 0.8);
  assert.equal(ratioFor('r32', 3000, 2000), 1.5);
  assert.equal(ratioFor('r32', 2000, 3000), 2 / 3);
  assert.equal(ratioFor('shot', 3000, 2000), null);
  assert.equal(ratioChoiceOf(null, 3000, 2000), 'shot');
  assert.equal(ratioChoiceOf({ ...DEFAULT_FRAMING, ratio: 0.8 }, 3000, 2000), 'r45');
  assert.equal(ratioChoiceOf({ ...DEFAULT_FRAMING, ratio: 1.23, free: true }, 3000, 2000), 'free');
  const turned = turnFrame({ ...DEFAULT_FRAMING, ratio: 0.8, straighten: 2, size: 0.5 }, -1);
  assert.deepEqual(turned, { ratio: null, turns: 3, straighten: 2, x: 0.5, y: 0.5 });
  const rect = { x0: 0.1, y0: 0.2, x1: 0.5, y1: 0.6 };
  assert.deepEqual(uprightToStored(rect, 0), rect);
  for (const turns of [1, 2, 3]) {
    const there = uprightToStored(rect, turns);
    const back = uprightToStored(there, (4 - turns) % 4);
    for (const key of ['x0', 'y0', 'x1', 'y1'] as const) assert.ok(Math.abs(back[key] - rect[key]) < 1e-9, `${turns} turns round-trips`);
  }
});

test('Masks: six areas of your own at most, Auto masks and range helpers are not listed', () => {
  let masks = [createMask('linear', 'auto-subject')];
  for (let i = 1; i <= 6; i += 1) {
    const added = addUserLayer(masks, ovalLayer(`v3-area-${i}`));
    assert.ok(added.ok, `area ${i} added`);
    masks = added.ok ? added.masks : masks;
  }
  assert.equal(userLayers(masks).length, 6);
  const seventh = addUserLayer(masks, gradientLayer('v3-area-7'));
  assert.deepEqual(seventh, { ok: false, reason: 'full' });
  const duplicate = addUserLayer([], ovalLayer('x'));
  assert.ok(duplicate.ok && !addUserLayer(duplicate.masks, ovalLayer('x')).ok);
  // A gradient limited to the brights (a sky with no model): the helper is not a listed area.
  const sky = addUserLayer([], gradientLayer('g1'));
  assert.ok(sky.ok);
  const limited = limitToBrightness(sky.ok ? sky.masks : [], 'g1', 'highlights');
  assert.equal(limited.length, 2);
  assert.deepEqual(userLayers(limited).map((m) => m.id), ['g1']);
  assert.deepEqual(masksFromJson(masksToJson(limited)), limited, 'round-trips');
  assert.deepEqual(addUserLayer([], rangeLayer('r1', 'shadows')).ok, true);
});

test('Similar area: a selection becomes a small stored grid, soft edge kept, at most 128 cells a side', () => {
  const w = 300, h = 200;
  const data = new Uint8Array(w * h);
  for (let y = 0; y < 100; y += 1) for (let x = 0; x < w; x += 1) data[y * w + x] = 1;
  const grid = selectionToGrid({ mask: { w, h, data }, share: 0.5, refused: null });
  assert.equal(grid.mask.w, 128);
  assert.equal(grid.mask.h, 85);
  const cells = Buffer.from(grid.mask.data, 'base64');
  assert.equal(cells.length, 128 * 85);
  assert.equal(cells[0], 255);
  assert.equal(cells[cells.length - 1], 0);
  assert.equal(grid.share, 0.5);
  const soft = selectionToGrid({ mask: { w: 2, h: 1, data: new Uint8Array([1, 0]), soft: new Uint8Array([200, 40]) }, share: 0.5, refused: null });
  assert.deepEqual([...Buffer.from(soft.mask.data, 'base64')], [200, 40]);
});

test('Brush: pen pressure read back from the brush size the pen hook reports', () => {
  assert.equal(pressureFromFeel(10 * 0.35, 10), 0);
  assert.equal(pressureFromFeel(10 * 1.6, 10), 1);
  assert.ok(Math.abs(pressureFromFeel(10 * 0.975, 10) - 0.5) < 1e-9);
  assert.equal(pressureFromFeel(5, 0), 0.5);
});

test('History: named steps with their states; a step after going back drops the ones ahead', () => {
  const log = new HistoryLog();
  const s = (n: number) => editSignature({ recipe: { ...DEFAULT_EDIT, exposure: n }, strength: 1, framing: null, autoParts: [] });
  log.start('p', '', s(0));
  log.record('p', 'Exposure +1', s(0), s(1));
  log.record('p', 'Exposure +2', s(1), s(2));
  log.record('p', 'nothing', s(2), s(2));
  assert.deepEqual(log.entries('p').map((e) => e.label), ['', 'Exposure +1', 'Exposure +2']);
  assert.equal(log.position('p', s(1)), 1);
  assert.equal(log.position('p', s(9)), -1);
  // Back at step 1, a new step replaces step 2.
  log.record('p', 'Exposure +3', s(1), s(3));
  assert.deepEqual(log.entries('p').map((e) => e.label), ['', 'Exposure +1', 'Exposure +3']);
  // A step from a state no named step left (a change elsewhere) keeps that state as an unnamed step.
  log.record('p', 'Exposure +5', s(4), s(5));
  assert.deepEqual(log.entries('p').map((e) => e.label), ['', 'Exposure +1', 'Exposure +3', '', 'Exposure +5']);
  assert.equal(walkDirection(3, 1), 'undo');
  assert.equal(walkDirection(1, 3), 'redo');
  assert.equal(walkDirection(-1, 0), 'undo');
  assert.equal(walkDirection(2, 2), null);
  assert.notEqual(s(1), editSignature({ recipe: { ...DEFAULT_EDIT, exposure: 1 }, strength: 0.5, framing: null, autoParts: [] }));
  assert.notEqual(s(1), editSignature({ recipe: { ...DEFAULT_EDIT, exposure: 1 }, strength: 1, framing: { ...DEFAULT_FRAMING, ratio: 1 }, autoParts: [] }));
});
