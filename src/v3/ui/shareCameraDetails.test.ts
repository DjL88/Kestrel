import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cameraDetailsFor, cameraDetailsPatch, type SharePrefs } from './share/shareState';

const prefs = (cameraDetails: Record<string, boolean> = {}) => ({ file: 'jpeg', quality: 92, overlayCopy: true, cameraDetails, presets: [], marks: [], into: 'files', platformSize: false, editReceipt: false, snap: true }) as SharePrefs;

test('Include camera details is off by default and kept per project', () => {
  let p = prefs();
  assert.equal(cameraDetailsFor(p, 'p1'), false, 'off unless turned on');
  p = { ...p, ...cameraDetailsPatch(p, 'p1', true) };
  assert.equal(cameraDetailsFor(p, 'p1'), true);
  assert.equal(cameraDetailsFor(p, 'p2'), false, 'another project keeps its own choice');
  assert.equal(cameraDetailsFor(p, null), false);
  p = { ...p, ...cameraDetailsPatch(p, 'p1', false) };
  assert.equal(cameraDetailsFor(p, 'p1'), false);
  assert.deepEqual(p.cameraDetails, {}, 'turned off leaves nothing behind');
});
