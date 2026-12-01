import assert from 'node:assert/strict';
import test from 'node:test';
import { canLinkFiles } from '../../providers/v3LinkedFiles';
import { DEFAULT_SETTINGS, settingsFromV2Display } from './settings';

test('a V2 user\'s text size and calm display carry into V3; everything else is V3\'s default', () => {
  assert.deepEqual(settingsFromV2Display(null), DEFAULT_SETTINGS);
  assert.deepEqual(settingsFromV2Display({ theme: 'night', textSize: '100', calm: false }), DEFAULT_SETTINGS);
  const v2 = settingsFromV2Display({ theme: 'contrast', textSize: '150', font: 'readable', calm: true });
  assert.equal(v2.textScale, 1.5);
  assert.equal(v2.calmMotion, true);
  assert.equal(v2.calmReadouts, true);
  assert.equal(v2.theme, DEFAULT_SETTINGS.theme, 'V2\'s colour theme is not carried');
  assert.equal(settingsFromV2Display({ textSize: '125' }).textScale, 1.25);
  assert.equal(settingsFromV2Display({ textSize: '400', calm: 'yes' }).textScale, 1, 'unknown values are the default');
  assert.equal(settingsFromV2Display({ calm: 'yes' }).calmMotion, false);
});

test('V3 projects remember their photos in the desktop app on a computer by default; phones, browsers and the owner\'s switch do not', () => {
  assert.equal(canLinkFiles(true, false, false), true);
  assert.equal(canLinkFiles(true, true, false), false, 'phone and tablet shells hand over copies');
  assert.equal(canLinkFiles(false, false, false), false, 'a browser is never given a path');
  assert.equal(canLinkFiles(true, false, true), false, 'the owner\'s switch turns it off');
  assert.equal(canLinkFiles(), false, 'outside the desktop app (this test) it is off');
});
