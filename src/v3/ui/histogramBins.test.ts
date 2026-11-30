import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BINS, histogramOf, histogramPath, shareText } from './histogramBins';
import { burstSharpness, rgbaTo16, skyClipFromPreview } from './checksInput';
import type { V3Photo } from '../contract';

const rgba = (pixels: [number, number, number][]) => Uint8ClampedArray.from(pixels.flatMap(([r, g, b]) => [r, g, b, 255]));

test('histogram: 64 bins, tallest luminance bin is 1, clipping counted in words-ready shares', () => {
  const h = histogramOf(rgba([[255, 255, 255], [0, 0, 0], [128, 128, 128], [255, 10, 10]]));
  assert.equal(h.luma.length, BINS);
  assert.equal(h.pixels, 4);
  assert.equal(h.highlightsClipped, 0.5, 'any channel at 255');
  assert.equal(h.shadowsClipped, 0.25, 'every channel at 0');
  assert.equal(Math.max(...h.luma, ...h.red, ...h.green, ...h.blue), 1);
  assert.equal(histogramPath(h.luma, 64, 10).split(' ').length, BINS);
});

test('histogram: shares said plainly', () => {
  assert.deepEqual(shareText(0), { key: 'shareValue', value: '0' });
  assert.deepEqual(shareText(0.0004), { key: 'shareTiny', value: '0.1' });
  assert.deepEqual(shareText(0.004), { key: 'shareValue', value: '0.4' });
  assert.deepEqual(shareText(0.123), { key: 'shareValue', value: '12' });
});

const frame = (w: number, h: number, fill: (x: number, y: number) => [number, number, number]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const [r, g, b] = fill(x, y); const i = (y * w + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
};

test('clipped sky from the screen: white that the stage still held is recoverable, all-channel white is blown', () => {
  // Top quarter white on screen; in the stage its left half held detail (200) and its right half was clipped.
  const after = frame(32, 32, (_, y) => (y < 8 ? [255, 255, 255] : [40, 50, 70]));
  const stage = frame(32, 32, (x, y) => (y < 8 ? (x < 16 ? [200, 205, 210] : [255, 255, 255]) : [40, 50, 70]));
  const report = skyClipFromPreview(after, stage)!;
  assert.ok(report);
  assert.ok(Math.abs(report.ofFrame.looksWhite - 0.25) < 1e-9);
  assert.ok(Math.abs(report.ofFrame.recoverable - 0.125) < 1e-9);
  assert.ok(Math.abs(report.ofFrame.blown - 0.125) < 1e-9);
  assert.ok(report.headroomEv > 0, 'measured headroom from the stage');
  assert.equal(skyClipFromPreview(after, null), null, 'no stage: no split, no Fix (unknown stays unknown)');
  assert.equal(skyClipFromPreview(after, frame(16, 16, () => [0, 0, 0])), null, 'different sizes are not compared');
  assert.equal(rgbaTo16(frame(8, 8, () => [255, 0, 1])).data[0], 65535);
});

test('burst sharpness: rank among the burst by measured sharpness; alone is null', () => {
  const photo = (id: string, sharp: number, size = 3) => ({ id, groupId: 'g', groupSize: size, measures: { peakSharpness: sharp } } as unknown as V3Photo);
  const all = [photo('a', 0.4), photo('b', 0.9), photo('c', 0.6)];
  assert.deepEqual(burstSharpness(all, all[1]), { size: 3, sharpnessRank: 0 });
  assert.deepEqual(burstSharpness(all, all[0]), { size: 3, sharpnessRank: 2 });
  assert.equal(burstSharpness([photo('x', 0.5, 1)], photo('x', 0.5, 1)), null);
});

test('clipped sky: a blown sky the highlight shoulder laid down to 253 grey still counts as clipped and blown', () => {
  const after = frame(32, 32, (_, y) => (y < 8 ? [253, 253, 253] : [40, 50, 70]));
  const stage = frame(32, 32, (_, y) => (y < 8 ? [255, 255, 255] : [40, 50, 70]));
  const report = skyClipFromPreview(after, stage)!;
  assert.ok(Math.abs(report.ofFrame.looksWhite - 0.25) < 1e-9, 'counted although the screen shows 253');
  assert.ok(Math.abs(report.ofFrame.blown - 0.25) < 1e-9, 'all three channels clipped in the stage');
  assert.equal(report.ofFrame.recoverable, 0);
});
