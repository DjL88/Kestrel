import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { V3Photo } from '../contract';
import { Tile } from './Tile';

const photo: V3Photo = {
  id: 'test-photo', name: 'test.jpg', size: 1, kind: 'jpeg', stage: 'measured',
  exif: {}, thumbUrl: null, measures: null, groupId: 'test-photo', groupRank: 0,
  groupSize: 1, scene: 0, tier: 'good', decision: null, rating: 0, picked: false,
  edit: {
    status: 'none', progress: 0, auto: null, recipe: null, strength: 1,
    beforeUrl: null, afterUrl: null, maskUrl: null, fromSensor: false, pixels: null, message: null,
  },
  problem: null,
};

function card(overrides: Partial<V3Photo> = {}, compact = false) {
  return renderToStaticMarkup(createElement(Tile, {
    photo: { ...photo, ...overrides }, top: 0, left: 0, width: compact ? 110 : 180,
    height: compact ? 170 : 250, selected: false, compact,
    onSelect: () => {}, onOpen: () => {},
  }));
}

for (const compact of [false, true]) {
  test(`Choose card shows a working-copy badge without other statuses (compact=${compact})`, () => {
    assert.doesNotMatch(card({}, compact), /data-testid="v3-copy-badge"/);
    const copy = card({ copyOf: 'original', copyNumber: 2 }, compact);
    assert.match(copy, /data-testid="v3-copy-badge"/);
    assert.match(copy, /Copy 2/);
  });

  test(`Choose card reserves the status line before a named subject (compact=${compact})`, () => {
    const named: Partial<V3Photo> = {
      subjectName: { name: 'White-throated dipper', source: 'person', sure: true },
    };
    for (const change of [{}, { picked: true }, { decision: 'keep' as const }]) {
      const html = card({ ...named, ...change }, compact);
      const status = html.indexOf('v3-tile-line v3-tile-badges');
      assert.ok(status >= 0, 'status row exists');
      assert.match(html, /min-height:1lh/);
      assert.ok(html.indexOf('v3-tile-line v3-tile-named') > status, 'subject comes after badges');
      assert.match(html, /title="White-throated dipper"/);
    }
  });
}

test('Choose card retains explicit star shapes on a compact card', () => {
  assert.match(card({ rating: 3 }, true), /class="v3-stars"/);
});

test('four in-camera stars are four visible shapes, not a number and a symbol', () => {
  const html = card({ kind: 'raw', exif: { cameraRating: 4 }, picked: true });
  const camera = html.match(/<span class="v3-stars v3-camera-stars"[^>]*>(.*?)<\/span>/)?.[1];
  assert.ok(camera);
  assert.equal((camera.match(/<svg /g) ?? []).length, 4);
  assert.match(html, /title="[^"]*4[^"]*in the camera[^"]*"/);
  assert.doesNotMatch(html, /★4 in camera/);
  assert.ok(html.indexOf('v3-camera-stars') < html.indexOf('v3-tile-badges'), 'stars sit above the crowded status row');
  assert.doesNotMatch(card({ exif: { cameraRating: 4 }, rating: 2 }), /v3-camera-stars/, 'the InFlight rating takes precedence');
});

test('Choose shows a confident model name without a question mark and leaves tentative names out', () => {
  for (const compact of [false, true]) {
    const sure = card({ subjectName: { name: 'Atlantic puffin', source: 'model', sure: true } }, compact);
    assert.match(sure, /data-testid="v3-tile-subject" data-mark="suggested"/);
    assert.doesNotMatch(sure, /v3-tile-subject-mark/);
    const tentative = card({ subjectName: { name: 'Atlantic puffin', source: 'model', sure: false } }, compact);
    assert.doesNotMatch(tentative, /Atlantic puffin|v3-tile-subject-mark/);
  }
});
