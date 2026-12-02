import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { V3Photo } from '../contract';
import { pickStatus, renderWord, detailAlert } from './editStatus';
import { classifySwipeOn, classifyVerticalSwipe, clampPanTo, clampZoom, pinchScale, wheelScale } from './gestures';

const photo = (status: string, confidence: 'high' | 'low' = 'high') => ({
  edit: { status, auto: { subject: { confidence } } },
} as unknown as V3Photo);

test('pick status: Ready, Editing, Waiting, Needs a look, Could not edit, always a word', () => {
  assert.equal(pickStatus(photo('ready')).kind, 'ready');
  assert.equal(pickStatus(photo('editing')).kind, 'editing');
  assert.equal(pickStatus(photo('developing')).kind, 'editing');
  assert.equal(pickStatus(photo('queued')).kind, 'waiting');
  assert.equal(pickStatus(photo('left-as-shot')).kind, 'look');
  assert.equal(pickStatus(photo('ready', 'low')).kind, 'look', 'subject not found with any confidence');
  assert.equal(pickStatus(photo('failed')).kind, 'failed');
  for (const s of ['ready', 'editing', 'queued', 'left-as-shot', 'failed']) assert.ok(pickStatus(photo(s)).word.length > 0);
});

test('render word: a draft is always Preview; Exact only when the engine says so', () => {
  assert.equal(renderWord({ status: 'ready', renderState: 'exact' }, true).state, 'preview');
  assert.equal(renderWord({ status: 'ready', renderState: 'exact' }, false).state, 'exact');
  assert.equal(renderWord({ status: 'ready', renderState: 'refining' }, false).state, 'refining');
  assert.equal(renderWord({ status: 'ready', renderState: 'preview' }, false).state, 'preview');
});

test('gestures (Edit): a quick flick UP is the next photo, DOWN the previous; sideways never changes photo', () => {
  assert.equal(classifyVerticalSwipe(5, -120, 200), 'next');
  assert.equal(classifyVerticalSwipe(-10, 140, 300), 'previous');
  assert.equal(classifyVerticalSwipe(-160, 10, 200), null, 'sideways is not a photo change on Edit');
  assert.equal(classifyVerticalSwipe(80, -90, 200), null, 'too diagonal');
  assert.equal(classifyVerticalSwipe(0, -200, 1500), null, 'too slow');
  assert.equal(classifySwipeOn('y', 0, -120, 200), 'next');
  assert.equal(classifySwipeOn('x', -120, 0, 200), 'next', 'screens not moved over keep sideways');
});

test('gestures (Edit canvas): the zoom limit is the canvas’s own, and a picture smaller than the frame does not move', () => {
  assert.equal(clampZoom(12, 40), 12);
  assert.equal(clampZoom(80, 40), 40);
  assert.equal(pinchScale(10, 100, 200, 40), 20);
  assert.ok(wheelScale(30, -50, 40) <= 40);
  assert.deepEqual(clampPanTo({ x: 500, y: 500 }, 1, { width: 800, height: 600 }, { width: 400, height: 300 }), { x: 0, y: 0 });
  assert.deepEqual(clampPanTo({ x: 500, y: -500 }, 4, { width: 800, height: 600 }, { width: 400, height: 300 }), { x: 400, y: -300 });
});

test('readiness badge: only picks and best photos, Finding subject → Developing → Ready to edit, always a word', async () => {
  const { readinessBadge } = await import('./editStatus');
  const r = (over: Partial<NonNullable<V3Photo['ready']>>) => ({
    subject: 'done', labels: 'done', species: 'skipped', mask: 'done', develop: 'skipped', edit: 'skipped', readyToEdit: true, ...over,
  }) as NonNullable<V3Photo['ready']>;
  const pick = (ready: V3Photo['ready'], picked = true, tier: V3Photo['tier'] = 'good') => ({ ready, picked, tier });
  assert.equal(readinessBadge(pick(undefined)), null, 'not taken by the pipeline yet');
  assert.equal(readinessBadge(pick(r({}), false, 'good')), null, 'not a pick or a best photo: nothing');
  assert.equal(readinessBadge(pick(r({ subject: 'running', readyToEdit: false })))?.kind, 'finding');
  assert.equal(readinessBadge(pick(r({ mask: 'waiting', readyToEdit: false })))?.kind, 'finding');
  assert.equal(readinessBadge(pick(r({ develop: 'running', readyToEdit: false })))?.kind, 'developing');
  assert.equal(readinessBadge(pick(r({}), false, 'best'))?.kind, 'ready');
  for (const over of [{ subject: 'running' as const }, { develop: 'running' as const }, {}]) assert.ok(readinessBadge(pick(r(over)))!.word.length > 0);
});

test('not full detail: short words that fit the row in every state, and the full explanation in the tooltip', () => {
  const now = 100_000;
  const screen = 'On screen: the 2,700 px review picture, enlarged ×3.1';
  const timedOut = detailAlert({ step: 'failed', message: 'msgDetailTimedOut', startedAt: now - 90_000 } as never, now, screen, true)!;
  assert.equal(timedOut.short, 'Not full detail: enlarged preview');
  assert.equal(timedOut.failed, true);
  assert.match(timedOut.long, /took too long/);
  assert.match(timedOut.long, /enlarged ×3\.1/);
  const making = detailAlert({ step: 'developing', startedAt: now - 12_000 } as never, now, screen, true)!;
  assert.equal(making.short, 'Making full detail · 12 s');
  assert.equal(detailAlert({ step: 'waiting', waitingFor: 'edit' } as never, now, screen, true)!.short, 'Full detail waiting its turn');
  assert.equal(detailAlert(null, now, screen, true)!.short, 'Not full detail yet: enlarged preview');
  assert.equal(detailAlert(null, now, 'On screen: full detail', false), null);
  // Short enough for the row on a 1366-class laptop beside After | Before, Compare and zoom (about 40 characters).
  for (const alert of [timedOut, making]) assert.ok(alert.short.length <= 40, alert.short);
});
