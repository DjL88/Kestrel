import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { planSkyFix, type SkyClipReport } from '../../core/clippedSky';
import { DEFAULT_EDIT } from '../../core/photoEdits';
import { SkyFix } from './ChecksList';

const shares = { looksWhite: 0.006, rebuildable: 0.006, recoverable: 0, blown: 0 };
const report: SkyClipReport = {
  scope: 'sky-approximate', shares, ofFrame: shares, areaShare: 0.5, headroomEv: 0,
  blownMap: { w: 1, h: 1, cells: new Uint8Array(1) }, samples: 1000,
};
const noop = () => {};
const view = (measured: SkyClipReport) => renderToStaticMarkup(createElement(SkyFix, {
  report: measured, plan: planSkyFix(measured, DEFAULT_EDIT), showing: false, onApply: noop, onClose: noop, onShow: noop,
}));

test('a partly clipped sky names the darkening action without promising reconstruction', () => {
  const html = view(report);
  assert.match(html, /Darken sky · one Undo/);
  assert.match(html, /does not rebuild clipped colours/);
  assert.doesNotMatch(html, /not available yet|Rebuilt from/);
});

test('a diagnosis without an applicable recipe does not offer Apply', () => {
  const html = view({ ...report, scope: 'frame' });
  assert.match(html, /No adjustment to apply/);
  assert.match(html, /does not rebuild clipped colours/);
  assert.doesNotMatch(html, /v3-sky-fix-apply/);
});
