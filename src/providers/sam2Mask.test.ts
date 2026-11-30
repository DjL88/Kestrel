import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoSubjectMask, sam2Status } from './sam2Mask';
import * as tapSelect from './tapSelect';
import { findSubjectClassical } from '../core/classicalSubject';
import { classicalResult } from '../core/subjectMaskFusion';
import { SAM2_1_TINY, OPTIONAL_MODELS, optionalModelBytes } from '../core/optionalModels';
import { ownerSwitchOffForModel, parseSwitchDoc, setOwnerSwitches, NO_SWITCHES } from '../core/featureSwitches';

function bird(width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const inside = ((x - width / 2) / (width * 0.12)) ** 2 + ((y - height / 2) / (height * 0.1)) ** 2 <= 1;
    rgba.set(inside ? [60, 45, 35, 255] : [120, 170, 230, 255], (y * width + x) * 4);
  }
  return rgba;
}

test('auto subject: with the model kept out, or the pack not offered in this build, the classical subject exactly as today', async () => {
  const width = 320, height = 200;
  const rgba = bird(width, height);
  const expected = classicalResult(findSubjectClassical({ rgba, width, height }), width, height);
  assert.ok(expected, 'the classical finder sees the synthetic bird');
  assert.deepEqual(await autoSubjectMask({ rgba, width, height, useModel: false }), expected);
  // No pack address in a test build: the status is 'unavailable', so nothing is loaded and nothing is fetched.
  assert.equal(await sam2Status(), 'unavailable');
  assert.deepEqual(await autoSubjectMask({ rgba, width, height, detections: [{ box: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 }, score: 0.9 }] }), expected);
  // Nothing at all: no classical subject and no box.
  const flat = new Uint8ClampedArray(width * height * 4).fill(128);
  assert.equal(await autoSubjectMask({ rgba: flat, width, height }), null);
});

test('tap to select keeps its interface, now answered by the SAM 2.1 pack', async () => {
  for (const name of ['tapSelectStatus', 'downloadTapSelect', 'removeTapSelect', 'encodePhoto', 'selectSubjects', 'segmentBoxes', 'isPhotoEncoded', 'unionSamMasks']) {
    assert.equal(typeof (tapSelect as Record<string, unknown>)[name], 'function', name);
  }
  assert.equal(tapSelect.KEPT_ENCODINGS, 3);
  assert.equal(await tapSelect.tapSelectStatus(), 'unavailable');
  await assert.rejects(() => tapSelect.selectSubjects('never-read', [{ taps: [{ x: 1, y: 1, add: true }] }]), /not been read/);
});

test('the SAM 2.1 pack: four pinned files (graphs and their weights), no pickle, offered as a download and switchable off', () => {
  assert.ok(OPTIONAL_MODELS.includes(SAM2_1_TINY));
  assert.deepEqual(Object.keys(SAM2_1_TINY.files).sort(), ['decoder', 'decoder-data', 'encoder', 'encoder-data']);
  for (const file of Object.values(SAM2_1_TINY.files)) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/);
    assert.ok(file.bytes > 0);
    assert.match(file.file ?? '', /\.onnx(_data)?$/, 'ONNX only, never a pickle (.pt, .bin)');
  }
  assert.ok(optionalModelBytes(SAM2_1_TINY) > 70e6 && optionalModelBytes(SAM2_1_TINY) < 80e6, 'about 74 MB in all');
  assert.equal(ownerSwitchOffForModel(`${SAM2_1_TINY.id}.encoder`), false, 'amber: on unless the owner switches it off');
  setOwnerSwitches(parseSwitchDoc({ 'subject-outline': { device: false } }));
  try {
    assert.equal(ownerSwitchOffForModel(`${SAM2_1_TINY.id}.encoder`), true);
    assert.equal(ownerSwitchOffForModel(`${SAM2_1_TINY.id}.decoder`), true);
  } finally {
    setOwnerSwitches(NO_SWITCHES);
  }
});
