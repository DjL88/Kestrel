import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyCamera, friendlyLens } from './autoCorrectNames';
import {
  addRow, appendField, applyPreset, DEFAULT_ROWS_BLOCK, drawnRows, fieldText, MAX_ROWS, moveRow, OVERLAY_FIELD_NAMES,
  OVERLAY_ROW_WORDS_EN, parseRowText, readRowsBlock, removeRow, rowText, savePreset, shutterText, snapToNine, textFromV2Fields,
  updateRow, type OverlayFacts,
} from './overlayRows';

const nikon: OverlayFacts = {
  make: 'NIKON CORPORATION', model: 'NIKON Z 8', lens: 'NIKKOR Z 600mm f/6.3 VR S', exposureTime: 1 / 2500, fNumber: 6.3,
  iso: 3200, focalLength: 600, takenAt: Date.UTC(2026, 10, 29, 14, 5), title: 'Red kite', place: 'Gigrin Farm', filename: 'DSC_4411.NEF',
};

test('fields read from the photo, with tidied camera and lens names', () => {
  assert.equal(fieldText('Camera', nikon), friendlyCamera('NIKON Z 8'));
  assert.doesNotMatch(fieldText('Camera', nikon), /CORPORATION/);
  assert.equal(fieldText('Lens', nikon), friendlyLens('NIKKOR Z 600mm f/6.3 VR S'));
  assert.equal(fieldText('Camera', nikon, { rawNames: true }), 'NIKON Z 8');
  assert.equal(fieldText('Shutter', nikon), '1/2500 s');
  assert.equal(fieldText('Aperture', nikon), 'f/6.3');
  assert.equal(fieldText('ISO', nikon), 'ISO 3200');
  assert.equal(fieldText('Focal', nikon), '600 mm');
  assert.equal(fieldText('Date', nikon, { timeZone: 'UTC' }), '29 November 2026');
  assert.equal(fieldText('Time', nikon, { timeZone: 'UTC' }), '14:05');
  assert.equal(shutterText(0.5), '0.5 s');
  assert.equal(shutterText(2), '2 s');
  assert.equal(shutterText(1 / 250), '1/250 s');
  assert.equal(fieldText('Camera', { make: 'SONY', model: 'ILCE-7RM5' }), friendlyCamera('SONY ILCE-7RM5'));
});

test('the wireframe rows', () => {
  assert.deepEqual(drawnRows(DEFAULT_ROWS_BLOCK, nikon).map((r) => r.text), [
    'Red kite', `${fieldText('Camera', nikon)} · ${fieldText('Lens', nikon)}`, '1/2500 s · f/6.3 · ISO 3200',
  ]);
});

test('a missing field is dropped with its separator, never guessed', () => {
  const noAperture = { ...nikon, fNumber: undefined };
  assert.equal(rowText('{Shutter} · {Aperture} · {ISO}', noAperture), '1/2500 s · ISO 3200');
  assert.equal(rowText('{Aperture} · {Shutter} · {ISO}', noAperture), '1/2500 s · ISO 3200');
  assert.equal(rowText('{Shutter} · {ISO} · {Aperture}', noAperture), '1/2500 s · ISO 3200');
  assert.equal(rowText('{Shutter} | {Aperture} | {ISO}', { iso: 100 }), 'ISO 100');
  assert.equal(rowText('{Place} · {Date}', {}), '');
  assert.equal(rowText('{Lens}', { lens: 'Not recorded' }), '');
  assert.equal(rowText('© Dave · {Date}', {}), '© Dave', 'typed words stay');
  assert.equal(rowText('{Wingspan} · {ISO}', { iso: 400 }), '{Wingspan} · ISO 400', 'an unknown token stays as typed');
  assert.equal(rowText('{iso} and {focal length}', { iso: 400, focalLength: 300 }), 'ISO 400 and 300 mm', 'tokens ignore case and spaces');
  // A row left empty is not drawn.
  const block = { at: 'bottom' as const, rows: [{ id: 'a', text: '{Place}', style: 'small' as const, shown: true }, { id: 'b', text: '{ISO}', style: 'small' as const, shown: true }] };
  assert.deepEqual(drawnRows(block, { iso: 800 }).map((r) => r.id), ['b']);
});

test('rows: add, remove, update, reorder, hide; at most twelve', () => {
  let block = addRow(DEFAULT_ROWS_BLOCK, '{Date}');
  assert.equal(block.rows.length, 5);
  assert.equal(block.rows[4].id, 'row-5');
  block = moveRow(block, 4, 0);
  assert.equal(block.rows[0].text, '{Date}');
  block = updateRow(block, 'row-5', { shown: false, style: 'title' });
  assert.deepEqual([block.rows[0].shown, block.rows[0].style], [false, 'title']);
  block = removeRow(block, 'row-5');
  assert.deepEqual(block.rows.map((r) => r.id), DEFAULT_ROWS_BLOCK.rows.map((r) => r.id));
  for (let i = 0; i < 20; i += 1) block = addRow(block);
  assert.equal(block.rows.length, MAX_ROWS);
  assert.equal(appendField('', 'ISO'), '{ISO}');
  assert.equal(appendField('{Shutter}', 'ISO'), '{Shutter} · {ISO}');
  assert.equal(DEFAULT_ROWS_BLOCK.rows.length, 4, 'the default is never changed');
});

test('nine-point snapping', () => {
  assert.equal(snapToNine(0.1, 0.9), 'bottom-left');
  assert.equal(snapToNine(0.5, 0.5), 'centre');
  assert.equal(snapToNine(0.95, 0.05), 'top-right');
});

test('presets save and apply; stored blocks read back safely', () => {
  let presets = savePreset([], '  Gear line ', DEFAULT_ROWS_BLOCK);
  presets = savePreset(presets, 'gear line', { ...DEFAULT_ROWS_BLOCK, at: 'top' });
  assert.equal(presets.length, 1, 'same name replaces');
  assert.equal(applyPreset(presets[0]).at, 'top');
  const read = readRowsBlock({ at: 'nowhere', rows: [{ id: 'a', text: 'x', style: 'huge' }, { id: 'a', text: 'dup' }, null, { id: 'b', text: 5 }] });
  assert.deepEqual(read, { at: 'bottom-left', rows: [{ id: 'a', text: 'x', style: 'normal', shown: true }] });
});

test('V2 rows carry over as token text', () => {
  assert.equal(textFromV2Fields(['camera', 'lens', 'custom'], ' Gigrin '), '{Camera} · {Lens} · Gigrin');
  assert.equal(parseRowText('{Camera} · x').length, 2);
});

test('every field has a British English name', () => {
  for (const field of OVERLAY_FIELD_NAMES) assert.ok(OVERLAY_ROW_WORDS_EN[`overlayField${field}`], field);
});
