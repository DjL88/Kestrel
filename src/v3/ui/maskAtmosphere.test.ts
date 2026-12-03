import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_EDIT } from '../../core/photoEdits';
import { applyMasks, fullContext } from '../../core/masks';
import { editRgb16, master16Blocker } from '../../core/master16';
import { withGradientFields } from '../../core/v3Masks';
import { maskIsActive, validMasks, type Mask } from '../../core/maskTypes';
import { atmosphereAmount, atmosphereKind, atmosphereLayer, withAtmosphereAmount, type AtmosphereKind } from './maskAtmosphere';

const size = 25;
const render = (mask: Mask) => {
  const source = Array.from({ length: size * size }, (_, i) => {
    const v = (i % size) <= 16 ? 35 : 225;
    return [v, v, v];
  });
  const screen = new Uint8ClampedArray(source.flatMap(rgb => [...rgb, 255]));
  const master = new Uint16Array(source.flatMap(rgb => rgb.map(v => v * 257)));
  applyMasks(screen, size, size, [mask], fullContext(size, size));
  editRgb16({ width: size, height: size, data: master }, { ...DEFAULT_EDIT, masks: [mask] });
  for (let p = 0; p < source.length; p++) {
    assert.ok(Math.abs(screen[4 * p] - master[3 * p] / 257) <= 1.1, `matching 8/16-bit render at ${p}`);
  }
  return (x: number, y: number) => screen[(y * size + x) * 4];
};
function layer(kind: AtmosphereKind) {
  const built = atmosphereLayer([], kind);
  assert.ok(built.ok);
  return built.mask;
}

test('Soft light raises midtones inside a soft oval, without changing pixels outside it', () => {
  const out = render(withAtmosphereAmount(layer('light'), 'light', 100));
  assert.ok(out(12, 12) > 35);
  assert.ok(out(16, 12) > 35 && out(16, 12) < out(12, 12), 'feather softens falloff');
  assert.equal(out(1, 1), 35);
  assert.equal(out(24, 12), 225);
});

test('Haze lifts shadows and softens bright tones only on the covered side of the gradient', () => {
  const out = render(withAtmosphereAmount(layer('haze'), 'haze', 75));
  assert.ok(out(3, 1) > 35);
  assert.ok(out(22, 1) < 225);
  assert.equal(out(3, 24), 35);
  assert.equal(out(22, 24), 225);
});

test('Side light puts a neutral midtone lift on the chosen side with an unchanged far side', () => {
  const mask = withAtmosphereAmount(layer('side'), 'side', 100);
  const left = render(mask);
  assert.ok(left(2, 12) > left(8, 12), 'lift tails off away from the source');
  assert.ok(left(8, 12) > 35);
  assert.equal(left(16, 12), 35);
  assert.equal(left(24, 12), 225);
  const right = render(withGradientFields(mask, { startX: 90, startY: 50, endX: 35, endY: 50 }));
  assert.equal(right(2, 12), 35);
  assert.ok(right(24, 12) > 225);
});

test('the templates are ordinary persistent masks, with independent tint and reversible strength', () => {
  for (const kind of ['light', 'side', 'haze'] as const) {
    const mask = JSON.parse(JSON.stringify(layer(kind))) as Mask;
    assert.ok(validMasks([mask]));
    assert.equal(atmosphereKind(mask), kind);
    assert.equal(atmosphereAmount(mask, kind), 38);
    assert.equal(master16Blocker({ ...DEFAULT_EDIT, masks: [mask] }, undefined), null);
    assert.equal(maskIsActive(withAtmosphereAmount(mask, kind, 0)), false);
    assert.equal(atmosphereAmount(withAtmosphereAmount(mask, kind, 111), kind), 100);
    assert.equal(withAtmosphereAmount({ ...mask, edit: { ...mask.edit, warmth: -0.5 } }, kind, 0).edit.warmth, -0.5);
    const next = atmosphereLayer([mask], kind);
    assert.ok(next.ok && next.mask.id !== mask.id);
  }
});
