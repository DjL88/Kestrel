import assert from 'node:assert/strict';
import test from 'node:test';
import {
  autoWantsRecovery, pulledForRecovery, pureWhiteShare, recoveryEvOf, RECOVERY_HIGHLIGHTS_PULL, RECOVERY_WHITE_SHARE, sameDevelop, withRecovery,
} from './highlightRecovery';
import { recipeAtStrength } from './autoDevelop';
import { recipeWithoutParts } from './autoParts';
import { DEFAULT_EDIT, type PhotoEdit } from './photoEdits';
import { master16Blocker } from './master16';

function picture(width: number, height: number, whiteRows: number) {
  const data = new Uint16Array(width * height * 3).fill(30000);
  data.fill(65535, 0, width * whiteRows * 3);
  return { width, height, data };
}

test('pure white share counts pixels white in every channel, not one channel alone', () => {
  assert.equal(pureWhiteShare(picture(100, 100, 0)), 0);
  assert.equal(pureWhiteShare(picture(100, 100, 25)), 0.25);
  const oneChannel = picture(10, 10, 0);
  for (let i = 0; i < oneChannel.data.length; i += 3) oneChannel.data[i] = 65535;
  assert.equal(pureWhiteShare(oneChannel), 0);
  // Large pictures are sampled on a grid, with the same answer for a uniform band.
  assert.ok(Math.abs(pureWhiteShare(picture(2000, 1500, 150)) - 0.1) < 0.01);
  assert.equal(pureWhiteShare({ width: 0, height: 0, data: new Uint16Array(0) }), 0);
});

test('the trigger: Auto suggests it from 1 % pure white (calibrated on the CC0 Z 8 frames), not for a few white pixels', () => {
  assert.equal(RECOVERY_WHITE_SHARE, 0.01);
  for (const clipped of [0.0874, 0.0954, 0.0998]) assert.equal(autoWantsRecovery(clipped), true, `blown sky ${clipped}`);
  for (const clean of [0, 0.0011]) assert.equal(autoWantsRecovery(clean), false, `no blown highlights ${clean}`);
  assert.equal(autoWantsRecovery(undefined), false);
});

test('the recipe carries it as a develop input in thousandths of an EV, only below 0 and never past -3', () => {
  assert.equal(recoveryEvOf(DEFAULT_EDIT), undefined);
  assert.equal(recoveryEvOf({ ...DEFAULT_EDIT, recoveryEv: 0 }), undefined);
  assert.equal(recoveryEvOf({ ...DEFAULT_EDIT, recoveryEv: 1 }), undefined);
  assert.equal(recoveryEvOf({ ...DEFAULT_EDIT, recoveryEv: Number.NaN }), undefined);
  assert.equal(recoveryEvOf({ ...DEFAULT_EDIT, recoveryEv: -1.87549 }), -1.875);
  assert.equal(recoveryEvOf({ ...DEFAULT_EDIT, recoveryEv: -7 }), -3);
  assert.equal(withRecovery(DEFAULT_EDIT, null), DEFAULT_EDIT);
  assert.equal(withRecovery(DEFAULT_EDIT, 0), DEFAULT_EDIT);
  assert.equal(withRecovery(DEFAULT_EDIT, -1.25).recoveryEv, -1.25);
  assert.equal(sameDevelop(DEFAULT_EDIT, { ...DEFAULT_EDIT, exposure: 1 }), true);
  assert.equal(sameDevelop(DEFAULT_EDIT, withRecovery(DEFAULT_EDIT, -1)), false);
});

test('Strength never blends it: on at any strength above 0, off at 0; switching Auto\'s highlights part off removes it', () => {
  const auto: PhotoEdit = { ...DEFAULT_EDIT, exposure: 1, highlights: -0.5, recoveryEv: -1.5 };
  assert.equal(recipeAtStrength(auto, 0.37).recoveryEv, -1.5);
  assert.equal(recipeAtStrength(auto, 0.37).exposure, 0.37);
  assert.equal(recipeAtStrength(auto, 1).recoveryEv, -1.5);
  assert.equal(recipeAtStrength(auto, 0).recoveryEv, undefined);
  assert.equal(recipeWithoutParts(auto, ['highlights']).recoveryEv, undefined);
  assert.equal(recipeWithoutParts(auto, ['lift']).recoveryEv, -1.5);
});

test('the person\'s ask: Highlights pulled to the threshold or lower, on a recipe without it yet', () => {
  assert.equal(RECOVERY_HIGHLIGHTS_PULL, -1);
  assert.equal(pulledForRecovery({ ...DEFAULT_EDIT, highlights: -0.95 }), false);
  assert.equal(pulledForRecovery({ ...DEFAULT_EDIT, highlights: -1 }), true);
  assert.equal(pulledForRecovery({ ...DEFAULT_EDIT, highlights: -2 }), true);
  assert.equal(pulledForRecovery({ ...DEFAULT_EDIT, highlights: -2, recoveryEv: -1 }), false, 'already on');
});

test('the 16-bit render and export accept it (already in the develop) and refuse a broken value', () => {
  assert.equal(master16Blocker({ ...DEFAULT_EDIT, recoveryEv: -1.875 }, undefined), null);
  assert.match(master16Blocker({ ...DEFAULT_EDIT, recoveryEv: -4 }, undefined) ?? '', /highlight recovery is invalid/);
  assert.match(master16Blocker({ ...DEFAULT_EDIT, recoveryEv: Number.NaN }, undefined) ?? '', /invalid/);
});
