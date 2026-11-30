import assert from 'node:assert/strict';
import test from 'node:test';
import { planVideo, type VideoPlan } from '../core/videoMotion';
import { checkVideoPictures, renderVideo, type RgbaSource } from './videoRender';

const pic = (width: number, height: number): RgbaSource => ({ width, height, data: new Uint8ClampedArray(4) });

function plan(sources: { width: number; height: number }[], style: 'zoomIn' | 'picksSlideshow' = 'zoomIn'): VideoPlan {
  const r = planVideo({ style, shape: '9:16', durationSeconds: 6, easing: 'calm', outputLongEdge: 480, sources });
  assert.equal(r.ok, true);
  return r as VideoPlan;
}

test('pictures of exactly the planned sizes are accepted', () => {
  assert.equal(checkVideoPictures(plan([{ width: 640, height: 480 }]), [pic(640, 480)]), null);
  assert.equal(checkVideoPictures(plan([{ width: 640, height: 480 }, { width: 800, height: 600 }], 'picksSlideshow'), [pic(640, 480), pic(800, 600)]), null);
});

test('a larger decode than the plan was made for is refused, not rendered on mis-scaled crops', () => {
  const p = plan([{ width: 640, height: 480 }]);
  assert.equal(checkVideoPictures(p, [pic(1280, 960)]), 'video.error.pictureSizeMismatch');
  assert.equal(checkVideoPictures(p, [pic(320, 240)]), 'video.error.pictureSizeMismatch');
  assert.equal(checkVideoPictures(p, [pic(640, 481)]), 'video.error.pictureSizeMismatch');
});

test('a slideshow pick of the wrong size or a missing pick is refused', () => {
  const p = plan([{ width: 640, height: 480 }, { width: 800, height: 600 }], 'picksSlideshow');
  assert.equal(checkVideoPictures(p, [pic(640, 480), pic(640, 480)]), 'video.error.pictureSizeMismatch');
  assert.equal(checkVideoPictures(p, [pic(640, 480)]), 'video.error.missingPicture');
});

test('renderVideo reports the size mismatch before trying to encode', async () => {
  const out = await renderVideo({ plan: plan([{ width: 640, height: 480 }]), pictures: [pic(1280, 960)] });
  assert.deepEqual(out, { ok: false, reason: 'video.error.pictureSizeMismatch' });
});
