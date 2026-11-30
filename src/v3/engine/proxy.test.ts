import assert from 'node:assert/strict';
import test from 'node:test';
import type { Rgb16Image } from '../../core/master16';
import { createMask, type Mask } from '../../core/maskTypes';
import { makeProxy, proxyEdge, PROXY_EDGE_COMPUTER, PROXY_EDGE_PHONE } from './proxy';

function picture(width: number, height: number): Rgb16Image {
  const data = new Uint16Array(width * height * 3);
  for (let i = 0; i < data.length; i += 1) data[i] = (i * 97) % 65536;
  return { width, height, data };
}

test('proxy edge: 2048 on a computer, 1280 on a phone, requests clamped', () => {
  assert.equal(proxyEdge(undefined, 2560), PROXY_EDGE_COMPUTER);
  assert.equal(proxyEdge(undefined, 844), PROXY_EDGE_PHONE);
  assert.equal(proxyEdge(5000), 2048);
  assert.equal(proxyEdge(10), 256);
});

test('the proxy is never larger than its cap and keeps the shape', () => {
  const proxy = makeProxy(picture(400, 300), { exposure: 0, warmth: 0, colour: 0 }, 200);
  assert.equal(proxy.width, 200);
  assert.equal(proxy.height, 150);
  assert.equal(proxy.rgba.length, 200 * 150 * 4);
  const small = makeProxy(picture(100, 80), { exposure: 0, warmth: 0, colour: 0 }, 2048);
  assert.equal(small.width, 100, 'never enlarged');
});

test('one alpha plane per active mask, reused while its shape is unchanged', () => {
  const radial: Mask = { ...createMask('radial', 'r'), edit: { exposure: 1 } };
  const off: Mask = { ...createMask('linear', 'l'), edit: {} };
  const first = makeProxy(picture(120, 80), { exposure: 0, warmth: 0, colour: 0, masks: [radial, off] }, 120);
  assert.deepEqual(first.maskAlphas.map((m) => m.id), ['r']);
  assert.equal(first.maskAlphas[0].alpha.length, 120 * 80);
  assert.ok(first.maskAlphas[0].alpha.some((v) => v > 200) && first.maskAlphas[0].alpha.some((v) => v < 20));
  const slider = makeProxy(picture(120, 80), { exposure: 0, warmth: 0, colour: 0, masks: [{ ...radial, edit: { exposure: 2 } }, off] }, 120, first.maskAlphas);
  assert.equal(slider.maskAlphas[0].alpha, first.maskAlphas[0].alpha, 'a slider move reuses the alpha');
  const moved = makeProxy(picture(120, 80), { exposure: 0, warmth: 0, colour: 0, masks: [{ ...radial, cx: 0.2 } as Mask, off] }, 120, first.maskAlphas);
  assert.notEqual(moved.maskAlphas[0].alpha, first.maskAlphas[0].alpha, 'a moved mask is made again');
});
