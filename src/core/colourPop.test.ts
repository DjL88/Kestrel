import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleColourPop } from './colourPop';
import { createMask, maskIsActive, validMasks, type Mask } from './maskTypes';
import { applyMasks, fullContext } from './masks';
import { editRgb16, master16Blocker } from './master16';
import { DEFAULT_EDIT } from './photoEdits';

const source = [220, 32, 34, 220, 34, 32, 26, 66, 224, 22, 168, 31, 220, 127, 34, 113, 113, 113];
const pixels8 = () => Uint8ClampedArray.from(source.flatMap((v, i) => i % 3 === 2 ? [v, 255] : [v]));
const pixels16 = () => Uint16Array.from(source.map(v => v * 257));
const rgbAt = (data: ArrayLike<number>, p: number, stride: number) => Array.from({ length: 3 }, (_, c) => data[p * stride + c]);
const redPop: Mask = { ...createMask('linear', 'pop'), kind: 'linear', x1: 0.62, x2: 0.63, y1: 0, y2: 0, feather: 0, colourPop: 'red' };
const grey = (rgb: number[]) => rgb.every(v => v === rgb[0]);

test('Colour Pop keeps reds on both sides of the hue circle and changes only the masked area', () => {
  const screen = pixels8();
  applyMasks(screen, 6, 1, [redPop], fullContext(6, 1));
  for (const p of [0, 1, 4, 5]) assert.deepEqual(rgbAt(screen, p, 4), source.slice(p * 3, p * 3 + 3));
  for (const p of [2, 3]) assert.ok(grey(rgbAt(screen, p, 4)));
  assert.equal(screen[11], 255, 'opacity unchanged');
  const master = pixels16();
  editRgb16({ width: 6, height: 1, data: master }, { ...DEFAULT_EDIT, masks: [redPop] });
  for (let p = 0; p < 6; p++) for (let c = 0; c < 3; c++) assert.ok(Math.abs(master[p * 3 + c] / 257 - screen[p * 4 + c]) <= 1);
  assert.ok(grey(rgbAt(master, 2, 3)));
  assert.ok(rgbAt(master, 2, 3)[0] % 257, '16-bit luminance was not quantised to 8 bits');
});

test('Colour Pop honours finishing after local detail, full-frame masks, and hiding the mask', () => {
  const brush: Mask = { ...createMask('brush', 'all'), invert: true, colourPop: 'blue', edit: { texture: 0.6 } };
  const master = pixels16();
  editRgb16({ width: 6, height: 1, data: master }, { ...DEFAULT_EDIT, masks: [brush] });
  assert.ok(grey(rgbAt(master, 0, 3)));
  assert.equal(grey(rgbAt(master, 2, 3)), false);
  const untouched = pixels16();
  editRgb16({ width: 6, height: 1, data: untouched }, { ...DEFAULT_EDIT, masks: [{ ...brush, hidden: true }] });
  assert.deepEqual(untouched, pixels16());
  const screen = pixels8();
  applyMasks(screen, 6, 1, [{ ...brush, colourPop: 'monochrome', edit: {} }], fullContext(6, 1));
  for (let p = 0; p < 6; p++) assert.ok(grey(rgbAt(screen, p, 4)));
});

test('Colour Pop round-trips in an ordinary mask recipe; an unknown colour cannot silently export', () => {
  const reopened = JSON.parse(JSON.stringify(redPop));
  assert.ok(validMasks([reopened]));
  assert.ok(maskIsActive(reopened));
  assert.equal(master16Blocker({ ...DEFAULT_EDIT, masks: [reopened] }, undefined), null);
  reopened.colourPop = 'unknown';
  assert.equal(validMasks([reopened]), false);
  assert.ok(master16Blocker({ ...DEFAULT_EDIT, masks: [reopened] }, undefined));
});

test('a second black-and-white mask can take colour out of a distracting red area', () => {
  const whole: Mask = { ...createMask('brush', 'whole'), invert: true, colourPop: 'red' };
  const firstOnly: Mask = { ...redPop, id: 'distraction', colourPop: 'monochrome', x1: 0.14, x2: 0.15 };
  const screen = pixels8();
  applyMasks(screen, 6, 1, [whole, firstOnly], fullContext(6, 1));
  assert.ok(grey(rgbAt(screen, 0, 4)), 'red distraction is grey');
  assert.deepEqual(rgbAt(screen, 1, 4), source.slice(3, 6), 'red subject is unchanged');
  assert.ok(grey(rgbAt(screen, 2, 4)));
  assert.ok(grey(rgbAt(screen, 4, 4)));
});

test('eyedropper measures hue in picture coordinates, rejects neutral samples, and wraps near red', () => {
  const picture = { width: 3, height: 1, data: Uint8ClampedArray.of(220,32,34,255, 128,129,130,255, 15,90,220,255) };
  assert.equal(sampleColourPop(picture, 0, 0), 359);
  assert.equal(sampleColourPop(picture, 0.5, 0.5), null);
  assert.equal(sampleColourPop(picture, 1, 1), 218);
  assert.equal(sampleColourPop(picture, Number.NaN, 0), null);
});

test('sampled hue and range are shared by both renderers and validated on reload', () => {
  const brush: Mask = { ...createMask('brush', 'all'), invert: true, colourPop: 'sampled', colourPopSample: 359, colourPopWidth: 5 };
  const photograph = [215, 65, 38, 24, 140, 220];
  const render = (mask: Mask) => {
    const screen = Uint8ClampedArray.from([...photograph.slice(0, 3), 255, ...photograph.slice(3), 255]);
    const master = Uint16Array.from(photograph.map(x => x * 257));
    applyMasks(screen, 2, 1, [mask], fullContext(2, 1));
    editRgb16({ width: 2, height: 1, data: master }, { ...DEFAULT_EDIT, masks: [mask] });
    for (let p = 0; p < 2; p++) for (let c = 0; c < 3; c++) assert.ok(Math.abs(master[p * 3 + c] / 257 - screen[p * 4 + c]) <= 1);
    return screen;
  };
  assert.ok(render(brush)[0] < photograph[0]);
  const broad = { ...brush, colourPopWidth: 35 };
  assert.equal(render(broad)[0], photograph[0]);
  assert.deepEqual(rgbAt(render(broad), 1, 4), rgbAt(render(brush), 1, 4), 'blue remains neutral outside the range');
  assert.ok(validMasks(JSON.parse(JSON.stringify([broad]))));
  assert.equal(validMasks([{ ...brush, colourPopSample: 360 }]), false);
  assert.equal(validMasks([{ ...brush, colourPopSample: undefined }]), false);
  assert.equal(validMasks([{ ...brush, colourPopWidth: 999 }]), false);
});
