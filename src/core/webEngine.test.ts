import assert from 'node:assert/strict';
import { test } from 'node:test';
import { webEngineTooOld } from './webEngine';

class Canvas { convertToBlob() { return null; } }
const current = { OffscreenCanvas: Canvas, createImageBitmap: () => null, Worker: class {} };

test('a current engine (Safari 16.4+, Chrome, Edge, Firefox) can run V3', () => {
  assert.equal(webEngineTooOld(current), false);
});

test('Safari before 16.4 (no OffscreenCanvas), or an engine missing any piece V3 reads photos with, is too old', () => {
  assert.equal(webEngineTooOld({ ...current, OffscreenCanvas: undefined }), true, 'Safari 15 on an un-updated macOS 11 or 12');
  assert.equal(webEngineTooOld({ ...current, OffscreenCanvas: class {} }), true, 'an OffscreenCanvas that cannot save a picture');
  assert.equal(webEngineTooOld({ ...current, createImageBitmap: undefined }), true);
  assert.equal(webEngineTooOld({ ...current, Worker: undefined }), true);
  assert.equal(webEngineTooOld({}), true);
});
