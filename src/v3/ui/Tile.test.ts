import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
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

describe('Choose card captions', () => {
  it.each([false, true])('shows a working-copy badge without other statuses (compact=%s)', (compact) => {
    expect(card({}, compact)).not.toContain('data-testid="v3-copy-badge"');
    const copy = card({ copyOf: 'original', copyNumber: 2 }, compact);
    expect(copy).toContain('data-testid="v3-copy-badge"');
    expect(copy).toContain('Copy 2');
  });

  it.each([false, true])('reserves the status line before a named subject (compact=%s)', (compact) => {
    const named: Partial<V3Photo> = {
      subjectName: { name: 'White-throated dipper', source: 'person', sure: true },
    };
    for (const change of [{}, { picked: true }, { decision: 'keep' as const }]) {
      const html = card({ ...named, ...change }, compact);
      const status = html.indexOf('v3-tile-line v3-tile-badges');
      expect(status).toBeGreaterThan(-1);
      expect(html).toContain('min-height:1lh');
      expect(html.indexOf('v3-tile-line v3-tile-named')).toBeGreaterThan(status);
      expect(html).toContain('title="White-throated dipper"');
    }
  });

  it('retains explicit star shapes on a compact card', () => {
    expect(card({ rating: 3 }, true)).toContain('class="v3-stars"');
  });
});
