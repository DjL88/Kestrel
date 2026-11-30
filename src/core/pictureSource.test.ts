import assert from 'node:assert/strict';
import test from 'node:test';
import { isRawCodec, pictureProvenance, shownProvenance } from './pictureSource';

test('a camera preview and a RAW develop are told apart, with the develop size', () => {
  assert.deepEqual(pictureProvenance('camera-preview', undefined), { kind: 'camera' });
  assert.deepEqual(pictureProvenance('raw-review', undefined), { kind: 'raw', size: 'screen' });
  assert.deepEqual(pictureProvenance('raw-full', 'other'), { kind: 'raw', size: 'full' });
});

test('Nikon HE and HE* are named only when the headers said so', () => {
  assert.deepEqual(pictureProvenance('raw-full', 'nikon-he'), { kind: 'raw', size: 'full', codec: 'nikon-he' });
  assert.deepEqual(pictureProvenance('camera-preview', 'nikon-he-star'), { kind: 'camera', codec: 'nikon-he-star' });
  assert.equal(pictureProvenance('raw-review', 'other')?.codec, undefined);
});

test('a JPEG or a picture with no recorded source gets no label', () => {
  assert.equal(pictureProvenance('original', 'nikon-he'), undefined);
  assert.equal(pictureProvenance(undefined, 'nikon-he'), undefined);
});

test('only known codecs are accepted from a saved project', () => {
  assert.ok(isRawCodec('nikon-he-star'));
  assert.ok(isRawCodec('other'));
  assert.equal(isRawCodec('nikon-he-plus'), false);
  assert.equal(isRawCodec(undefined), false);
});

test('the label follows the picture on screen: the zoomed-in part decides, and a full develop drawn small is a screen-size copy', () => {
  const screen = pictureProvenance('raw-review', 'nikon-he-star');
  const full = pictureProvenance('raw-full', 'nikon-he-star');
  // Nothing reported yet: the address's own source.
  assert.deepEqual(shownProvenance(screen, undefined), screen);
  assert.deepEqual(shownProvenance(screen, { screenCopy: false }), screen);
  // Zoomed in over the screen-size develop: the camera's full-size JPEG until the full develop is ready, then that.
  assert.deepEqual(shownProvenance(screen, { detail: 'camera-preview', screenCopy: false }), { kind: 'camera', zoomed: true, codec: 'nikon-he-star' });
  assert.deepEqual(shownProvenance(screen, { detail: 'raw-full', screenCopy: true }), { kind: 'raw', size: 'full', codec: 'nikon-he-star' });
  // The full develop drawn by the editor at screen size (an edit, or the 16-bit picture) is a screen-size copy.
  assert.deepEqual(shownProvenance(full, { screenCopy: true }), { kind: 'raw', size: 'screen', codec: 'nikon-he-star' });
  assert.deepEqual(shownProvenance(full, { screenCopy: false }), full);
  // A JPEG gets no label, whatever is drawn over it.
  assert.equal(shownProvenance(undefined, { detail: 'original', screenCopy: true }), undefined);
  assert.deepEqual(shownProvenance(screen, { detail: 'original', screenCopy: false }), screen);
});
