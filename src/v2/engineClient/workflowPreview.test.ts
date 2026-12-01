import assert from 'node:assert/strict';
import test from 'node:test';
import { COMPILED_FLAGS } from '../../core/features.ts';
import { WORKFLOW_PREVIEW_KEYS, v3StartPage, workflowPreviewOn } from './workflowPreview.ts';

test('saved views, next-to-review and the style learner ship on through compiled flags; the device switch alone defaults to off', () => {
  assert.equal(COMPILED_FLAGS.savedViews.default, true);
  assert.equal(COMPILED_FLAGS.nextToReview.default, true);
  assert.equal(COMPILED_FLAGS.editStyle.default, true);
  assert.equal(COMPILED_FLAGS.cullRules.default, false);
  assert.equal(workflowPreviewOn('savedViews', null), false);
  assert.equal(workflowPreviewOn('nextToReview', { getItem: () => null }), false);
  assert.equal(workflowPreviewOn('nextToReview', { getItem: () => 'true' }), false);
});

test('only this device switch, set to exactly 1, turns a preview on, and a storage error leaves it off', () => {
  const store = new Map<string, string>([[WORKFLOW_PREVIEW_KEYS.savedViews, '1']]);
  const storage = { getItem: (key: string) => store.get(key) ?? null };
  assert.equal(workflowPreviewOn('savedViews', storage), true);
  assert.equal(workflowPreviewOn('nextToReview', storage), false);
  assert.equal(workflowPreviewOn('savedViews', { getItem: () => { throw new Error('denied'); } }), false);
});

test('Open InFlight V3 holds over a restart in the desktop app only, and off changes nothing', () => {
  const on = { getItem: (key: string) => (key === WORKFLOW_PREVIEW_KEYS.v3Desktop ? '1' : null) };
  const off = { getItem: () => null };
  assert.equal(v3StartPage('/', true, on), '/v3.html');
  assert.equal(v3StartPage('/index.html', true, on), '/v3.html');
  assert.equal(v3StartPage('/V2Proto/', true, on), '/V2Proto/v3');
  assert.equal(v3StartPage('/', true, off), null);
  assert.equal(v3StartPage('/', false, on), null, 'a browser tab keeps V2 at start');
  assert.equal(v3StartPage('/', true, { getItem: () => { throw new Error('denied'); } }), null);
  assert.equal(v3StartPage('/', true, null), null);
});
