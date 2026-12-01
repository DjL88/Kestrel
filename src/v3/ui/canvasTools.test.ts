import assert from 'node:assert/strict';
import test from 'node:test';
import { GRID_MODES, gridLines, keptPhoto, moveTapPoint, nextGrid, TAP_POINT_START, versionsOf, copyNumberOf } from './canvasTools';
import { v3TextFor } from '../../i18n/areas/v3';

test('the grid cycles off → thirds → 3×3 → 4×4 → off, as V2 did plus thirds', () => {
  assert.deepEqual(GRID_MODES.map(nextGrid), ['thirds', '3x3', '4x4', 'off']);
  assert.deepEqual(gridLines('off'), { main: [], fine: [], points: [] });
  assert.equal(gridLines('thirds').points.length, 4, 'thirds rings its four crossing points');
  assert.deepEqual(gridLines('4x4').main, [25, 50, 75]);
  const three = gridLines('3x3');
  assert.equal(three.main.length, 2);
  assert.equal(three.fine.length, 6, 'each third split again');
  for (const mode of GRID_MODES) for (const at of [...gridLines(mode).main, ...gridLines(mode).fine]) assert.ok(at > 0 && at < 100);
});

test('versions: the original first, then its copies in order, from either one', () => {
  const photos = [
    { id: 'a' }, { id: 'c3', copyOf: 'a', copyNumber: 3 }, { id: 'b' }, { id: 'c2', copyOf: 'a', copyNumber: 2 },
  ];
  assert.deepEqual(versionsOf(photos, 'a').map((p) => p.id), ['a', 'c2', 'c3']);
  assert.deepEqual(versionsOf(photos, 'c3').map((p) => p.id), ['a', 'c2', 'c3']);
  assert.deepEqual(versionsOf(photos, 'b').map((p) => p.id), ['b']);
  assert.equal(copyNumberOf(photos[1]), 3);
  assert.equal(copyNumberOf(photos[0]), null);
});

test('a place keeps the photo you were on while it still shows it', () => {
  assert.equal(keptPhoto('b', [{ id: 'a' }, { id: 'b' }]), 'b');
  assert.equal(keptPhoto('z', [{ id: 'a' }]), null);
  assert.equal(keptPhoto(null, [{ id: 'a' }]), null);
});

test('every canvas word is short, has British English and is drafted in every language with its placeholders', () => {
  const en = v3TextFor('en-GB' as never) as unknown as Record<string, string>;
  const keys = ['gridTip', 'fullScreenTip', 'focusModeTip', 'copyMake', 'copyLabel', 'frameOriginal', 'brightHint'];
  for (const key of keys) assert.ok(en[key], key);
  for (const code of ['fr', 'de', 'es', 'nl', 'it', 'pt', 'da', 'sv', 'nb', 'fi', 'is', 'cy', 'gd', 'ga'] as const) {
    const words = v3TextFor(code as never) as unknown as Record<string, string>;
    for (const key of keys) {
      assert.ok(words[key] && words[key] !== en[key] || key === 'frameOriginal', `${code} ${key}`);
      for (const holder of en[key].match(/\{\w+\}/g) ?? []) assert.ok(words[key].includes(holder), `${code} ${key} keeps ${holder}`);
    }
  }
  // Tooltips are one line.
  for (const key of ['gridTip', 'fullScreenTip', 'focusModeTip', 'zoomFitTip', 'copyMakeTip']) assert.ok(!en[key].includes('\n') && en[key].length < 80, key);
});

test('keys: O cycles the grid, F is full screen, Shift+F is Focus, Mod+\' makes a copy; none while typing', async () => {
  const { photoKeyAction } = await import('./photoKeys');
  const ctx = { inField: false, onButton: false } as never;
  assert.deepEqual(photoKeyAction({ key: 'o', code: 'KeyO' }, ctx, false), { type: 'grid' });
  assert.deepEqual(photoKeyAction({ key: 'f', code: 'KeyF' }, ctx, false), { type: 'fullScreen' });
  assert.deepEqual(photoKeyAction({ key: 'F', code: 'KeyF', shiftKey: true }, ctx, false), { type: 'focusMode' });
  assert.deepEqual(photoKeyAction({ key: "'", code: 'Quote', ctrlKey: true }, ctx, false), { type: 'makeCopy' });
  assert.deepEqual(photoKeyAction({ key: "'", code: 'Quote', metaKey: true }, ctx, true), { type: 'makeCopy' });
  assert.equal(photoKeyAction({ key: 'o', code: 'KeyO' }, { inField: true, onButton: false } as never, false), null);
});

test('a too-bright subject (a puffin\'s white chest after Auto\'s lift) can be pulled back with Bright parts, keeping its order', async () => {
  const { applyPhotoEdit, DEFAULT_EDIT } = await import('../../core/photoEdits');
  const { BRIGHT_SLIDERS, sliderPatch } = await import('./sliders');
  // A synthetic bright subject: five near-white tones (feathers) and a mid-grey (the rock), as an 8-bit preview.
  const tones = [215, 228, 238, 246, 252, 120];
  const render = (edit: object) => {
    const pixels = new Uint8ClampedArray(tones.flatMap((v) => [v, v, v - 3, 255]));
    applyPhotoEdit(pixels, { ...DEFAULT_EDIT, ...edit });
    return tones.map((_, i) => pixels[i * 4]);
  };
  // What Auto does to a dark frame: a 1 EV lift with its highlight shoulder.
  const auto = { exposure: 2.5, rolloff: 0.6 };
  const lifted = render(auto);
  assert.ok(lifted.slice(0, 5).every((v) => v >= 245), `Auto leaves the whites looking clipped: ${lifted}`);
  assert.deepEqual(BRIGHT_SLIDERS.map((s) => s.field), ['highlights', 'whites']);
  for (const spec of BRIGHT_SLIDERS) assert.ok(spec.min <= -2, `${spec.field} reaches -2`);
  const pulled = { ...auto, ...sliderPatch(BRIGHT_SLIDERS[0], BRIGHT_SLIDERS[0].min), ...sliderPatch(BRIGHT_SLIDERS[1], BRIGHT_SLIDERS[1].min) };
  const recovered = render(pulled);
  assert.ok(Math.max(...recovered.slice(0, 5)) <= 200, `the whites come well below clipping: ${recovered}`);
  for (let i = 1; i < 5; i += 1) assert.ok(recovered[i] >= recovered[i - 1], 'brighter stays brighter');
  // Highlights works on the bright end: the mid-grey moves far less than the whites do.
  assert.ok(lifted[5] - recovered[5] < (lifted[4] - recovered[4]) / 2, `mid-tones move less: ${lifted[5]} → ${recovered[5]}, whites ${lifted[4]} → ${recovered[4]}`);
  // Half way is a usable middle: clearly darker than Auto, still bright.
  const half = render({ ...auto, ...sliderPatch(BRIGHT_SLIDERS[0], -1) });
  assert.ok(half[4] < 235 && half[4] > 190, `half way: ${half}`);
});

test('the keyboard tap point moves 2% a press, 10% with Shift, stays on the photo, and ignores other keys', () => {
  assert.deepEqual(moveTapPoint(TAP_POINT_START, 'ArrowRight', false), { x: 0.52, y: 0.5 });
  assert.deepEqual(moveTapPoint(TAP_POINT_START, 'ArrowUp', true), { x: 0.5, y: 0.4 });
  assert.deepEqual(moveTapPoint({ x: 0.01, y: 0.99 }, 'ArrowLeft', true), { x: 0, y: 0.99 });
  assert.deepEqual(moveTapPoint({ x: 0.5, y: 0.98 }, 'ArrowDown', true), { x: 0.5, y: 0.999 });
  assert.equal(moveTapPoint(TAP_POINT_START, 'Enter', false), null);
});
