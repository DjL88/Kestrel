import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_VIDEO, type VideoSettings } from './videoPlan';
import { MAX_KEPT_VIDEOS, cleanVideoSettings, keepVideo, readKeptVideos } from './share/shareView';

const area: VideoSettings = { ...DEFAULT_VIDEO, shape: '1:1', seconds: 12, start: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, end: { x: 0.3, y: 0.3, w: 0.2, h: 0.2 } };

test('a photo’s video area survives a round trip through storage', () => {
  const kept = keepVideo({}, 'A.jpg|1|', area);
  assert.deepEqual(readKeptVideos(JSON.stringify(kept))['A.jpg|1|'], area);
});

test('settings read back are checked: bad boxes and values fall back, seconds are clamped', () => {
  const clean = cleanVideoSettings({ style: 'explode', shape: '2:1', seconds: 99, start: { x: 0.8, y: 0, w: 0.5, h: 0.5 }, end: 'x', easing: 'lively' })!;
  assert.equal(clean.style, DEFAULT_VIDEO.style);
  assert.equal(clean.shape, DEFAULT_VIDEO.shape);
  assert.equal(clean.seconds, 15);
  assert.equal(clean.start, null);
  assert.equal(clean.end, null);
  assert.equal(clean.easing, 'lively');
  assert.equal(cleanVideoSettings('nope'), null);
  assert.deepEqual(readKeptVideos('{broken'), {});
});

test('Reset to defaults forgets one photo only; the store stays bounded', () => {
  let kept = keepVideo(keepVideo({}, 'a', area), 'b', area);
  kept = keepVideo(kept, 'a', null);
  assert.deepEqual(Object.keys(kept), ['b']);
  for (let i = 0; i < MAX_KEPT_VIDEOS + 5; i += 1) kept = keepVideo(kept, `p${i}`, area);
  assert.equal(Object.keys(kept).length, MAX_KEPT_VIDEOS);
  assert.ok(!('b' in kept));
});
