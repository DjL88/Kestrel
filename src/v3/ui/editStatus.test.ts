import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { V3Photo } from '../contract';
import { detailPossible, detailWords, isRefining, pickStatus, pictureWord, renderWord } from './editStatus';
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

// "Refining detail" from the moment full detail is needed (zoomed past the review picture) until every visible tile is
// drawn: never "Exact" over an enlarged working copy (review of #2070, gap 3).
test('picture word: Refining detail while zoomed past the review picture and tiles are missing, then Exact', () => {
  const exact = renderWord({ status: 'ready', renderState: 'exact' }, false);
  assert.deepEqual(pictureWord({ render: exact, detail: null, refining: false, before: false }), { word: 'Exact', state: 'exact' });
  assert.deepEqual(pictureWord({ render: exact, detail: null, refining: true, before: false }), { word: 'Refining detail', state: 'refining' },
    'before the engine has said anything (the short wait before asking, or an edit still being made)');
  const making = detailWords({ id: 'a', progress: 0.1, step: 'developing', startedAt: 0 }, 4_000);
  const said = pictureWord({ render: exact, detail: making, refining: true, before: false });
  assert.equal(said.state, 'refining');
  assert.match(said.word, /^Refining detail · .*4 s$/, 'what full detail is doing, never a frozen 0%');
  const failed = detailWords({ id: 'a', progress: 0, step: 'failed', message: 'msgDetailFailed' }, 0);
  assert.equal(pictureWord({ render: exact, detail: failed, refining: true, before: false }).state, 'failed', 'a failure is said, not "Refining"');
  assert.deepEqual(pictureWord({ render: exact, detail: making, refining: true, before: true }), { word: 'Exact', state: 'exact' }, 'Before shows the before picture');
});

test('detail possible: not for an unreadable or unsupported photo, a failed edit, or full detail that failed', () => {
  const p = (over: Record<string, unknown> = {}, status = 'ready') => ({ id: 'a', stage: 'measured', kind: 'jpeg', edit: { status }, ...over } as unknown as V3Photo);
  assert.equal(detailPossible(p(), null), true);
  assert.equal(detailPossible(p({}, 'editing'), null), true, 'an edit on its way: tiles come once it lands');
  assert.equal(detailPossible(p({ stage: 'unreadable' }), null), false);
  assert.equal(detailPossible(p({ kind: 'unsupported' }), null), false);
  assert.equal(detailPossible(p({}, 'failed'), null), false);
  assert.equal(detailPossible(p(), { id: 'a', progress: 0, step: 'failed', message: 'msgDetailFailed' }), false);
  assert.equal(detailPossible(p(), { id: 'b', progress: 0, step: 'failed', message: 'msgDetailFailed' }), true, 'another photo\'s failure');
  assert.equal(detailPossible(p(), { id: 'a', progress: 0.1, step: 'developing', startedAt: 0 }), true);
});

// Review of #2174: "Refining detail" only while tiles are outstanding. With more tiles on screen than are kept, the
// asked-for ones land and the word settles; the screen words still say the rest is the review picture, enlarged.
test('refining: only while detail is needed and tiles are still outstanding, then the word settles', () => {
  const base = { zoomedPast: true, before: false, possible: true, detail: true, settled: false };
  assert.equal(isRefining(base), true, 'tiles asked for and not all drawn');
  assert.equal(isRefining({ ...base, detail: false }), true, 'waiting for the edit the tiles need');
  assert.equal(isRefining({ ...base, settled: true }), false, 'every asked-for tile drawn: nothing more is being made');
  assert.equal(isRefining({ ...base, zoomedPast: false }), false);
  assert.equal(isRefining({ ...base, before: true }), false);
  assert.equal(isRefining({ ...base, possible: false }), false, 'no tiles can be made');
  const exact = renderWord({ status: 'ready', renderState: 'exact' }, false);
  assert.deepEqual(pictureWord({ render: exact, detail: null, refining: isRefining({ ...base, settled: true }), before: false }), { word: 'Exact', state: 'exact' });
});
