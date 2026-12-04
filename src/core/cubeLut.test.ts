import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyLutRgb16, applyLutRgba8, cleanLutRef, lookupLut, MAX_3D_SIZE, parseCube, registerLut, type CubeLut } from './cubeLut';
import { finishStageRgb16, shrinkRgb16, type Rgb16Image } from './master16';
import { isNeutralEdit, type PhotoEdit } from './photoEdits';

/** A synthetic 3D .cube: identity, or a warm look (red up, blue down) with a gentle S on green. */
function cube3d(size: number, look: (r: number, g: number, b: number) => [number, number, number], title = 'Synthetic'): string {
  const lines = ['# synthetic test LUT', `TITLE "${title}"`, `LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b += 1) for (let g = 0; g < size; g += 1) for (let r = 0; r < size; r += 1) {
    const v = look(r / (size - 1), g / (size - 1), b / (size - 1));
    lines.push(v.map((x) => x.toFixed(6)).join(' '));
  }
  return `${lines.join('\n')}\n`;
}
const identity = (r: number, g: number, b: number): [number, number, number] => [r, g, b];
const warm = (r: number, g: number, b: number): [number, number, number] => [Math.min(1, r * 1.1 + 0.02), g * g * (3 - 2 * g), b * 0.85];

const errorOf = (r: ReturnType<typeof parseCube>) => (r.ok ? 'ok' : r.error);

function parsed(text: string, name = ''): CubeLut {
  const result = parseCube(text, name);
  if (!result.ok) throw new Error(result.error);
  registerLut(result.lut);
  return result.lut;
}

function gradient(width: number, height: number): Rgb16Image {
  const data = new Uint16Array(width * height * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 3;
    data[i] = Math.round((x / (width - 1)) * 65535);
    data[i + 1] = Math.round((y / (height - 1)) * 65535);
    data[i + 2] = Math.round((0.5 + 0.4 * Math.sin((x + y) / 90)) * 65535);
  }
  return { width, height, data };
}

describe('parseCube', () => {
  it('reads a 3D LUT with its title, and gives the same id for the same table', () => {
    const a = parseCube(cube3d(5, warm, 'Warm film'));
    const b = parseCube(`\n\n${cube3d(5, warm, 'Other name')}`);
    const c = parseCube(cube3d(5, identity));
    if (!a.ok || !b.ok || !c.ok) throw new Error('parse failed');
    assert.deepEqual([a.lut.kind, a.lut.size, a.lut.name], ['3d', 5, 'Warm film']);
    assert.equal(a.lut.id, b.lut.id);
    assert.notEqual(c.lut.id, a.lut.id);
  });

  it('reads a 1D LUT and a Resolve input range', () => {
    const r = parseCube('LUT_1D_SIZE 3\nLUT_1D_INPUT_RANGE 0 1\n0 0 0\n0.25 0.5 0.75\n1 1 1\n', 'curve.cube');
    assert.ok(r.ok);
    if (r.ok) assert.deepEqual([r.lut.kind, r.lut.size, r.lut.name], ['1d', 3, 'curve']);
  });

  it('refuses malformed files with a reason', () => {
    assert.equal(errorOf(parseCube('')), 'empty');
    assert.equal(errorOf(parseCube('0 0 0\n')), 'noSize');
    assert.equal(errorOf(parseCube(`LUT_3D_SIZE ${MAX_3D_SIZE + 1}\n0 0 0\n`)), 'badSize');
    assert.equal(errorOf(parseCube('LUT_3D_SIZE 1\n0 0 0\n')), 'badSize');
    assert.equal(errorOf(parseCube('LUT_3D_SIZE 2\n0 0 0\n1 1 1\n')), 'wrongCount');
    assert.equal(errorOf(parseCube('LUT_1D_SIZE 2\n0 0 0\n1 NaN 1\n')), 'badLine');
    assert.equal(errorOf(parseCube('LUT_1D_SIZE 2\n0 0\n1 1 1\n')), 'badLine');
    assert.equal(errorOf(parseCube('LUT_1D_SIZE 2\nDOMAIN_MIN 1 1 1\nDOMAIN_MAX 0 0 0\n0 0 0\n1 1 1\n')), 'badDomain');
    assert.equal(errorOf(parseCube('LUT_1D_SIZE 2\nLUT_3D_SIZE 2\n0 0 0\n')), 'both');
    assert.equal(errorOf(parseCube('<html>not a cube</html>')), 'badLine');
    assert.equal(errorOf(parseCube('x'.repeat(13 * 1024 * 1024))), 'tooBig');
  });
});

describe('applying a LUT', () => {
  it('an identity LUT changes nothing beyond rounding; a lookup at grid points is exact', () => {
    const lut = parsed(cube3d(17, identity));
    const image = gradient(64, 48);
    const before = image.data.slice();
    applyLutRgb16(image.data, { id: lut.id, name: lut.name, amount: 1 });
    let worst = 0;
    for (let i = 0; i < before.length; i += 1) worst = Math.max(worst, Math.abs(before[i] - image.data[i]));
    assert.ok(worst <= 2, `worst ${worst}`);
    const warmLut = parsed(cube3d(5, warm));
    const out = [0, 0, 0];
    lookupLut(warmLut, 0.5, 0.25, 1, out);
    const want = warm(0.5, 0.25, 1);
    out.forEach((v, c) => assert.ok(Math.abs(v - want[c]) < 1e-5));
  });

  it('amount blends from the picture (0) to the full look (1), and a missing table changes nothing', () => {
    const lut = parsed(cube3d(9, warm));
    const base = gradient(16, 16);
    const full = base.data.slice(), half = base.data.slice(), none = base.data.slice(), missing = base.data.slice();
    applyLutRgb16(full, { id: lut.id, name: 'x', amount: 1 });
    applyLutRgb16(half, { id: lut.id, name: 'x', amount: 0.5 });
    applyLutRgb16(none, { id: lut.id, name: 'x', amount: 0 });
    assert.equal(applyLutRgb16(missing, { id: 'cube-3d-9-0000000000000000', name: 'x', amount: 1 }), false);
    assert.deepEqual(none, base.data);
    assert.deepEqual(missing, base.data);
    for (let i = 0; i < base.data.length; i += 1) assert.ok(Math.abs(half[i] - (base.data[i] + full[i]) / 2) <= 1);
  });

  it('a 1D LUT maps each channel on its own', () => {
    const lut = parsed('LUT_1D_SIZE 2\n0 0 0\n1 0.5 0\n');
    const px = new Uint8ClampedArray([200, 200, 200, 255]);
    applyLutRgba8(px, { id: lut.id, name: 'x', amount: 1 });
    assert.deepEqual(Array.from(px), [200, 100, 0, 255]);
  });

  it('keeps a recipe reference small and safe', () => {
    assert.deepEqual(cleanLutRef({ id: 'cube-3d-33-0123456789abcdef', name: ' My look.cube ', amount: 3 }), { id: 'cube-3d-33-0123456789abcdef', name: 'My look', amount: 1 });
    assert.equal(cleanLutRef({ id: '../../etc', name: 'x', amount: 1 }), undefined);
    assert.equal(cleanLutRef({ id: 'cube-3d-33-0123456789abcdef', name: 'x', amount: Number.NaN }), undefined);
  });
});

describe('preview equals export', () => {
  it('the LUT is part of the edit, runs in the shared finish, and strips, previews and exports agree', () => {
    const lut = parsed(cube3d(33, warm, 'Warm'));
    const ref = { id: lut.id, name: lut.name, amount: 0.8 };
    const recipe: PhotoEdit = { exposure: 0.3, warmth: 0, colour: 0.1, lut: ref };
    assert.equal(isNeutralEdit({ exposure: 0, warmth: 0, colour: 0, lut: ref }), false);
    assert.equal(isNeutralEdit({ exposure: 0, warmth: 0, colour: 0, lut: { ...ref, amount: 0 } }), true);

    // Export: the full-size picture through the shared finish.
    const full = gradient(1200, 800);
    const exported: Rgb16Image = { ...full, data: full.data.slice() };
    finishStageRgb16(exported, recipe);
    const plain: Rgb16Image = { ...full, data: full.data.slice() };
    finishStageRgb16(plain, { ...recipe, lut: undefined });
    let changed = 0;
    for (let i = 0; i < plain.data.length; i += 1) changed = Math.max(changed, Math.abs(plain.data[i] - exported.data[i]));
    assert.ok(changed > 2000, `changed ${changed}`);

    // A band of rows finished alone (100% tiles, banded export) is value for value the same.
    const rows = 100, start = 300;
    const strip: Rgb16Image = { width: 1200, height: rows, data: full.data.slice(start * 1200 * 3, (start + rows) * 1200 * 3) };
    finishStageRgb16(strip, recipe, 1200);
    assert.deepEqual(strip.data, exported.data.slice(start * 1200 * 3, (start + rows) * 1200 * 3));

    // Screen preview: the smaller working copy with the same recipe, against the export made smaller.
    const preview = shrinkRgb16(full, 400);
    const shown: Rgb16Image = { ...preview, data: preview.data.slice() };
    finishStageRgb16(shown, recipe);
    const exportSmall = shrinkRgb16(exported, 400);
    let worst = 0;
    for (let i = 0; i < exportSmall.data.length; i += 1) worst = Math.max(worst, Math.abs(exportSmall.data[i] - shown.data[i]));
    // Within one 8-bit level (257 in 16 bits) on a smooth picture.
    assert.ok(worst / 257 <= 1, `worst ${worst}`);
  });
});
