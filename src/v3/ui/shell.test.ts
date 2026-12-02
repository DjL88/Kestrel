import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DOCK, V2_FLOAT, clampFloat, dockStorageKey, firstFloatPosition, nextDockPlace, nudgeFloat, parseDockState, shellLayoutFor, shownDock, usesSheet,
} from './dock/dockRules';
import {
  EMPTY_MESSAGES, MAX_MESSAGE_MS, MIN_MESSAGE_MS, addMessage, dismissMessage, expireMessages, messageDuration, nextExpiry, setPaused,
} from './messageQueue';
import {
  DEFAULT_CONTROLS, canLearn, commandForSlot, sanitiseControls, slotForChord, withButtonCommand, withLearntChord,
} from './input/controls';
import { nextSliderValue } from './input/sliderDial';
import { EMPTY_PALM, PALM_GRACE_MS, brushFromPressure, isPenHover, palmFilter, penErases, pointerKind } from './input/pen';
import { DEFAULT_SETTINGS, sanitiseSettings } from './settings';
import { jobsFromSnapshot, jobsMarker, overallPercent, percentOf, receiptSignature } from './jobs';
import { newJob } from '../engine/jobs';
import type { V3Photo, V3Snapshot } from '../contract';

// ---------------------------------------------------------------- layout and docking

test('layout: phones and upright touch tablets get the phone layout; sideways tablets the desktop one with big targets', () => {
  assert.equal(shellLayoutFor({ width: 390, height: 844, coarse: true }), 'phone');
  assert.equal(shellLayoutFor({ width: 820, height: 1180, coarse: true }), 'tablet', 'iPad Air upright: the rail, and Edit keeps the sheet');
  assert.equal(shellLayoutFor({ width: 744, height: 1133, coarse: true }), 'phone', 'iPad mini upright is narrower than 768 px');
  assert.equal(shellLayoutFor({ width: 1180, height: 820, coarse: true }), 'tablet', 'iPad Air sideways');
  assert.equal(shellLayoutFor({ width: 1440, height: 900, coarse: false }), 'desktop');
  assert.equal(shellLayoutFor({ width: 900, height: 1000, coarse: false }), 'desktop', 'a tall desktop window is not a phone');
  assert.equal(shellLayoutFor({ width: 2560, height: 1440, coarse: false }), 'wide');
});

test('docking: Mod+Shift+D walks right, left, float, collapsed and round again; phones always show the sheet', () => {
  assert.equal(nextDockPlace('right'), 'left');
  assert.equal(nextDockPlace('left'), 'float');
  assert.equal(nextDockPlace('float'), 'collapsed');
  assert.equal(nextDockPlace('collapsed'), 'right');
  assert.equal(shownDock({ ...DEFAULT_DOCK, place: 'float' }, 'phone'), 'sheet');
  assert.equal(shownDock({ ...DEFAULT_DOCK, place: 'float' }, 'tablet'), 'float');
  assert.equal(shownDock({ ...DEFAULT_DOCK, place: 'right' }, 'tablet', true), 'sheet', 'Edit on a tablet held upright');
  assert.equal(usesSheet('tablet', { width: 820, height: 1180 }), true, 'iPad Air upright');
  assert.equal(usesSheet('tablet', { width: 1180, height: 820 }), false, 'iPad Air sideways docks');
  assert.equal(usesSheet('phone', { width: 844, height: 390 }), true, 'a phone always has the sheet');
  assert.equal(usesSheet('desktop', { width: 900, height: 1200 }), false, 'a tall computer window docks');
});

test('docking: remembered per panel and per screen size; anything unreadable is the default', () => {
  assert.notEqual(dockStorageKey('edit', 'desktop'), dockStorageKey('edit', 'wide'));
  assert.notEqual(dockStorageKey('edit', 'desktop'), dockStorageKey('share', 'desktop'));
  assert.deepEqual(parseDockState('{"place":"left","x":40.4,"y":"no"}'), { place: 'left', x: 40, y: null });
  assert.deepEqual(parseDockState('{"place":"upside-down"}'), DEFAULT_DOCK);
  assert.deepEqual(parseDockState('not json'), DEFAULT_DOCK);
  assert.deepEqual(parseDockState(null), DEFAULT_DOCK);
});

test('docking: a floating panel never leaves the window (V2 numbers), starts where V2 puts it, and the arrow keys move it', () => {
  const bounds = { viewWidth: 1440, viewHeight: 900, panelWidth: 340, keepVisible: V2_FLOAT.keepVisible, top: V2_FLOAT.top, margin: V2_FLOAT.margin };
  assert.deepEqual(clampFloat(-500, -500, bounds), { x: 12, y: 58 });
  assert.deepEqual(clampFloat(5000, 5000, bounds), { x: 1440 - 340 - 12, y: 900 - 160 });
  // V2 (stub.ts setPanelDock): 12 px in, 88 px down; V3 counts from the work area, right of the 72 px rail.
  assert.deepEqual(firstFloatPosition(bounds), { x: 12, y: 88 });
  assert.deepEqual(firstFloatPosition({ ...bounds, left: 72 }), { x: 84, y: 88 });
  assert.deepEqual(nudgeFloat({ x: 100, y: 100 }, 'ArrowRight', false, bounds), { x: 116, y: 100 });
  assert.deepEqual(nudgeFloat({ x: 100, y: 100 }, 'ArrowUp', true, bounds), { x: 100, y: 58 });
  assert.equal(nudgeFloat({ x: 100, y: 100 }, 'Enter', false, bounds), null);
  // A window narrower than the panel still keeps its left edge on screen.
  assert.deepEqual(clampFloat(300, 300, { ...bounds, viewWidth: 300 }), { x: 12, y: 300 });
});

// ---------------------------------------------------------------- messages that wait

test('messages: an error hides after 5 s like the rest, and stays in Recent messages (owner, 2 Dec 2026)', () => {
  let state = addMessage(EMPTY_MESSAGES, 'error', 'Could not save DSC_1.NEF', 0);
  assert.equal(messageDuration('error', 'x'), MAX_MESSAGE_MS);
  assert.equal(expireMessages(state, 4999).showing.length, 1);
  assert.equal(nextExpiry(state, 0), 5000);
  state = expireMessages(state, 5000);
  assert.equal(state.showing.length, 0);
  assert.equal(state.recent.length, 1, 'still in Recent messages');
  // The close button still dismisses one at once.
  state = addMessage(EMPTY_MESSAGES, 'error', 'Could not save DSC_2.NEF', 0);
  state = dismissMessage(state, state.showing[0].id);
  assert.equal(state.showing.length, 0);
  assert.equal(state.recent.length, 1);
});

test('messages: every message hides after 3 to 5 s: 3 s for a few words, more for a long sentence, never over 5 s', () => {
  assert.equal(MIN_MESSAGE_MS, 3000);
  assert.equal(MAX_MESSAGE_MS, 5000);
  assert.equal(messageDuration('info', 'Short'), 3000);
  assert.equal(messageDuration('done', 'x'.repeat(80)), 4000);
  assert.equal(messageDuration('info', 'x'.repeat(400)), 5000);
  let state = addMessage(EMPTY_MESSAGES, 'info', 'Panel docked on the left.', 1000);
  assert.equal(expireMessages(state, 1000 + 2999).showing.length, 1);
  state = expireMessages(state, 1000 + 3000);
  assert.equal(state.showing.length, 0);
});

test('messages: the clock stops while the pointer is over them or focus is inside', () => {
  let state = addMessage(EMPTY_MESSAGES, 'done', 'Saved 21 files.', 0);
  state = setPaused(state, true, 2000);
  state = expireMessages(state, 60_000);
  assert.equal(state.showing.length, 1, 'paused for a minute and still there');
  state = setPaused(state, false, 60_000);
  assert.equal(nextExpiry(state, 60_000), 1000, 'one second left of its three');
  assert.equal(expireMessages(state, 60_999).showing.length, 1);
  assert.equal(expireMessages(state, 61_000).showing.length, 0);
});

test('messages: the same words twice in a row are one message; errors are never pushed out by newer ones', () => {
  let state = addMessage(EMPTY_MESSAGES, 'info', 'Same', 0);
  state = addMessage(state, 'info', 'Same', 500);
  assert.equal(state.showing.length, 1);
  state = addMessage(EMPTY_MESSAGES, 'error', 'Broken', 0);
  for (let i = 0; i < 5; i += 1) state = addMessage(state, 'info', `Info ${i}`, i);
  assert.ok(state.showing.some((m) => m.kind === 'error'));
  assert.equal(state.showing.length, 3);
  assert.equal(state.recent[0].text, 'Info 4', 'newest first in Recent messages');
});

// ---------------------------------------------------------------- controls, dial, pen

test('controls: the dial turns the slider in use by default, and presses back to Auto', () => {
  assert.equal(commandForSlot(DEFAULT_CONTROLS, 'KNOB_CW'), 'slider.up');
  assert.equal(commandForSlot(DEFAULT_CONTROLS, 'KNOB_CCW'), 'slider.down');
  assert.equal(commandForSlot(DEFAULT_CONTROLS, 'KNOB_PRESS'), 'slider.reset');
  const photos = { ...DEFAULT_CONTROLS, dial: 'photos' as const };
  assert.equal(commandForSlot(photos, 'KNOB_CW'), 'photo.next');
  assert.equal(commandForSlot(photos, 'KNOB_PRESS'), 'photo.keep');
  assert.equal(commandForSlot({ ...DEFAULT_CONTROLS, dial: 'zoom' }, 'KNOB_CW'), 'view.zoomIn');
});

test('controls: buttons default to Undo, Next, Keep, Before and Zoom on F13 onwards, and a learnt key belongs to one slot', () => {
  assert.equal(slotForChord(DEFAULT_CONTROLS, 'F13'), 'K1');
  assert.equal(commandForSlot(DEFAULT_CONTROLS, 'K1'), 'edit.undo');
  assert.equal(commandForSlot(DEFAULT_CONTROLS, 'K4'), 'view.before');
  assert.equal(slotForChord(DEFAULT_CONTROLS, 'KeyA'), null);
  const learnt = withLearntChord(DEFAULT_CONTROLS, 'K2', 'F13');
  assert.equal(learnt.chords.K2, 'F13');
  assert.equal(learnt.chords.K1, '', 'F13 was taken off Button 1, never shared silently');
  const changed = withButtonCommand(DEFAULT_CONTROLS, 'K6', 'jobs.toggle');
  assert.equal(commandForSlot(changed, 'K6'), 'jobs.toggle');
  assert.equal(canLearn('Escape'), false);
  assert.equal(canLearn('F20'), true);
});

test('controls: a saved profile with unknown parts falls back to the defaults for those parts', () => {
  const back = sanitiseControls({ dial: 'spin', chords: { K1: 'F2', K2: 42 }, buttons: { K1: 'launch.rocket', K2: null, K3: 'view.zoom' }, gamepad: true });
  assert.equal(back.dial, 'slider');
  assert.equal(back.chords.K1, 'F2');
  assert.equal(back.chords.K2, DEFAULT_CONTROLS.chords.K2);
  assert.equal(back.buttons.K1, DEFAULT_CONTROLS.buttons.K1);
  assert.equal(back.buttons.K2, null);
  assert.equal(back.buttons.K3, 'view.zoom');
  assert.equal(back.gamepad, true);
});

test('dial: a step stays on the slider\'s grid and inside its range', () => {
  assert.equal(nextSliderValue(0, -5, 5, 0.1, 1), 0.1);
  assert.equal(nextSliderValue(0.3, -5, 5, 0.1, -10), -0.7);
  assert.equal(nextSliderValue(4.95, -5, 5, 0.1, 1), 5);
  assert.equal(nextSliderValue(-100, -100, 100, 1, -1), -100);
  assert.equal(nextSliderValue(Number.NaN, 0, 100, 1, 1), 1);
});

test('pen: a pen paints with pressure; a mouse or finger uses the brush as set', () => {
  const base = { size: 40, flow: 0.8 };
  assert.equal(pointerKind({ pointerType: 'pen' }), 'pen');
  assert.equal(pointerKind({ pointerType: '' }), 'mouse');
  assert.deepEqual(brushFromPressure('mouse', 0.5, base), base);
  assert.deepEqual(brushFromPressure('touch', 1, base), base);
  const light = brushFromPressure('pen', 0.1, base);
  const firm = brushFromPressure('pen', 1, base);
  assert.ok(light.size < base.size && firm.size > base.size);
  assert.ok(light.flow < firm.flow && firm.flow <= 1);
  assert.deepEqual(brushFromPressure('pen', 0, base), brushFromPressure('pen', 0.5, base), 'a zero reading is a medium press');
});

test('pen: the eraser end or the barrel button erases; hover is a pen with no buttons down', () => {
  assert.equal(penErases({ pointerType: 'pen', pointerId: 1, button: 5, buttons: 32 }), true);
  assert.equal(penErases({ pointerType: 'pen', pointerId: 1, button: 0, buttons: 2 }), true);
  assert.equal(penErases({ pointerType: 'pen', pointerId: 1, button: 0, buttons: 1 }), false);
  assert.equal(penErases({ pointerType: 'mouse', pointerId: 1, button: 2, buttons: 2 }), false);
  assert.equal(isPenHover({ pointerType: 'pen', pointerId: 1, buttons: 0 }), true);
  assert.equal(isPenHover({ pointerType: 'pen', pointerId: 1, buttons: 1 }), false);
});

test('pen: palm rejection ignores touches while the pen is down and just after, and cancels touches already down', () => {
  let r = palmFilter(EMPTY_PALM, { phase: 'down', kind: 'touch', pointerId: 7, time: 0 });
  assert.equal(r.accept, true, 'a finger alone pans');
  r = palmFilter(r.state, { phase: 'down', kind: 'pen', pointerId: 1, time: 10 });
  assert.deepEqual(r.cancel, [7], 'the resting palm is cancelled when the pen arrives');
  r = palmFilter(r.state, { phase: 'move', kind: 'touch', pointerId: 7, time: 20 });
  assert.equal(r.accept, false);
  r = palmFilter(r.state, { phase: 'down', kind: 'touch', pointerId: 8, time: 30 });
  assert.equal(r.accept, false, 'a new touch while the pen is down is ignored');
  r = palmFilter(r.state, { phase: 'up', kind: 'pen', pointerId: 1, time: 100 });
  r = palmFilter(r.state, { phase: 'down', kind: 'touch', pointerId: 9, time: 100 + PALM_GRACE_MS - 1 });
  assert.equal(r.accept, false, 'just after the pen lifts');
  r = palmFilter(r.state, { phase: 'down', kind: 'touch', pointerId: 10, time: 100 + PALM_GRACE_MS + 1 });
  assert.equal(r.accept, true, 'later, a finger works again');
});

// ---------------------------------------------------------------- settings

test('settings: unknown or missing values are the defaults; known ones are kept', () => {
  assert.deepEqual(sanitiseSettings(null), DEFAULT_SETTINGS);
  const back = sanitiseSettings({ theme: 'light', textScale: 3, calmMotion: true, overlay: { colour: 'magenta', style: 'sparkly' }, gestures: { swipe: false } });
  assert.equal(back.theme, 'light');
  assert.equal(back.textScale, 1);
  assert.equal(back.calmMotion, true);
  assert.deepEqual(back.overlay, { colour: 'magenta', style: 'tint' });
  assert.equal(back.gestures.swipe, false);
  assert.equal(back.gestures.pinch, true);
  assert.equal(back.look, 'classic');
  assert.equal(sanitiseSettings({ look: 'tide' }).look, 'tide');
  assert.equal(sanitiseSettings({ look: 'neon' }).look, 'classic');
});

test('settings: the Edit my best route is remembered (Auto edit all by default; off = edit by hand)', () => {
  assert.equal(DEFAULT_SETTINGS.autoEditAll, true);
  assert.equal(sanitiseSettings({ autoEditAll: false }).autoEditAll, false);
  assert.equal(sanitiseSettings({ autoEditAll: 'no' }).autoEditAll, true, 'an unknown value is the default');
});

// ---------------------------------------------------------------- jobs and receipts

function photo(id: string, patch: Partial<V3Photo> = {}): V3Photo {
  return {
    id, name: `${id}.NEF`, size: 1, kind: 'raw', stage: 'measured', exif: {}, thumbUrl: null, measures: null,
    groupId: id, groupRank: 0, groupSize: 1, scene: 0, tier: 'good', decision: null, rating: 0, picked: false,
    edit: { status: 'none', progress: 0, auto: null, recipe: null, strength: 1, beforeUrl: null, afterUrl: null, maskUrl: null, fromSensor: true, pixels: null, message: null },
    problem: null, ...patch,
  };
}
function snap(photos: V3Photo[], counts: Partial<V3Snapshot['counts']> = {}, importing = false): V3Snapshot {
  const total = photos.length;
  return {
    photos, importing, lastPick: null, canDevelopRaw: true, canDecodeHeic: null, jobs: [], detailProgress: null,
    counts: { total, measured: photos.filter((p) => p.stage === 'measured').length, arriving: photos.filter((p) => p.stage === 'arriving').length,
      unreadable: photos.filter((p) => p.stage === 'unreadable').length, picks: photos.filter((p) => p.picked).length, edited: 0, ...counts },
  };
}

test('jobs: reading photos is a running job with "n of N"; nothing at all means no jobs', () => {
  assert.deepEqual(jobsFromSnapshot(snap([])), { running: [], receipts: [] });
  const view = jobsFromSnapshot(snap([photo('a'), photo('b', { stage: 'arriving' })]));
  assert.equal(view.running.length, 1);
  assert.equal(view.running[0].id, 'import');
  assert.equal(view.running[0].status, '1 of 2');
  assert.equal(percentOf(1, 2), 50);
  // The Jobs bar's line: every counted step of every running job, unknown sizes left out, null when none is known.
  assert.equal(overallPercent([]), null);
  assert.equal(overallPercent([{ done: 0, total: 0 }]), null);
  assert.equal(overallPercent([{ done: 2, total: 8 }, { done: 6, total: 8 }]), 50);
  assert.equal(overallPercent([{ done: 9, total: 8 }, { done: 0, total: 0 }]), 100);
});

test('jobs: the import receipt names every file that could not be opened and every photo held for you', () => {
  const view = jobsFromSnapshot(snap([
    photo('a'), photo('b', { stage: 'unreadable', problem: 'not-a-known-key' }), photo('c', { tier: 'review' }), photo('d', { tier: 'review', decision: 'keep' }),
  ]));
  const receipt = view.receipts.find((r) => r.id === 'import')!;
  assert.match(receipt.summary, /3 read · originals untouched · 1 could not be opened/);
  assert.deepEqual(receipt.notes, ['1 held for you to look at']);
  assert.deepEqual(receipt.items.map((item) => [item.name, item.reason]), [['b.NEF', 'Could not be opened'], ['c.NEF', 'Held for you']]);
  assert.equal(receipt.failed, true);
});

test('jobs: editing the picks runs until every pick is settled, then its receipt names left-as-shot and failed photos', () => {
  const editing = jobsFromSnapshot(snap([
    photo('a', { picked: true, edit: { ...photo('a').edit, status: 'ready' } }),
    photo('b', { picked: true, edit: { ...photo('b').edit, status: 'developing' } }),
  ]));
  assert.equal(editing.running.find((job) => job.id === 'edit')?.status, '1 of 2');
  const done = jobsFromSnapshot(snap([
    photo('a', { picked: true, edit: { ...photo('a').edit, status: 'ready' } }),
    photo('b', { picked: true, edit: { ...photo('b').edit, status: 'left-as-shot' } }),
    photo('c', { picked: true, edit: { ...photo('c').edit, status: 'failed', message: 'unknown-key' } }),
  ]));
  const receipt = done.receipts.find((r) => r.id === 'edit')!;
  assert.equal(receipt.summary, '1 ready · 1 left as shot · 1 could not be edited');
  assert.deepEqual(receipt.items.map((item) => item.name), ['b.NEF', 'c.NEF']);
  assert.equal(receipt.failed, true);
});

test('jobs: picks edited by hand are no batch job: preparing the photo on screen shows nothing, as-shot photos are not counted', () => {
  const hand = (id: string, status: V3Photo['edit']['status'], strength: number) => photo(id, { picked: true, edit: { ...photo(id).edit, status, strength, byHand: true } });
  const preparing = jobsFromSnapshot(snap([hand('a', 'developing', 0), hand('b', 'none', 1), hand('c', 'none', 1)]));
  assert.equal(preparing.running.some((job) => job.id === 'edit'), false, 'no "Editing your best" while the photo on screen is prepared');
  const settled = jobsFromSnapshot(snap([hand('a', 'ready', 0), hand('b', 'none', 1)]));
  assert.equal(settled.receipts.some((r) => r.id === 'edit'), false, 'no "Editing done · 1 ready" for a photo opened as shot');
  // A pick edited with Auto beside them is still counted on its own.
  const mixed = jobsFromSnapshot(snap([hand('a', 'ready', 0), photo('d', { picked: true, edit: { ...photo('d').edit, status: 'ready', byHand: false } })]));
  assert.equal(mixed.receipts.find((r) => r.id === 'edit')?.title, 'Editing done · 1 ready');
});

test('jobs: the engine\'s own jobs (when the snapshot has them) are shown too; the Jobs mark stays until seen', () => {
  const base = snap([photo('a')]);
  const withJobs: V3Snapshot = { ...base, jobs: [
    { ...newJob('export-1', 'export', null, 7, 2), done: 3 },
    { ...newJob('export-0', 'export', null, 7, 1), done: 7, status: 'done', endedAt: 3, saved: { count: 7, where: null }, held: [{ id: 'h', name: 'h.NEF' }] },
  ] };
  const view = jobsFromSnapshot(withJobs);
  assert.ok(view.running.some((job) => job.id === 'export-1' && job.status === '3 of 7'));
  const exported = view.receipts.find((r) => r.id === 'export-0')!;
  assert.deepEqual(exported.items, [{ photoId: 'h', name: 'h.NEF', reason: 'Held for you' }]);
  assert.equal(jobsMarker(view, new Set()), 'done');
  assert.equal(jobsMarker(view, new Set(view.receipts.map(receiptSignature))), null);
});

test('jobs: engine-reported import and edit jobs replace the ones worked out from the photos (never shown twice)', () => {
  const photos = [
    photo('a', { picked: true, edit: { ...photo('a').edit, status: 'ready' } }),
    photo('b', { stage: 'unreadable', problem: 'not-a-known-key', picked: true, edit: { ...photo('b').edit, status: 'developing' } }),
  ];
  const base = snap(photos);
  const view = jobsFromSnapshot({ ...base, jobs: [
    { ...newJob('edit-1', 'edit-best', null, 2, 2), done: 1 },
    { ...newJob('import-1', 'import', null, 2, 1), done: 2, status: 'done', endedAt: 2, failed: [{ id: 'b', name: 'b.NEF', message: 'not-a-known-key' }] },
  ] });
  assert.deepEqual(view.running.map((job) => [job.id, job.title, job.status]), [['edit-1', 'Editing your best', '1 of 2']]);
  assert.deepEqual(view.receipts.map((r) => r.id), ['import-1']);
  const receipt = view.receipts[0];
  assert.equal(receipt.title, 'Import done · 1 read');
  assert.match(receipt.summary, /1 read · originals untouched · 1 could not be opened/);
  assert.deepEqual(receipt.items.map((item) => [item.name, item.reason]), [['b.NEF', 'Could not be opened']]);
  assert.equal(receipt.failed, true);
});

test('jobs list: engine jobs carry Stop (exports, editing your best) and Pause (editing your best); paused says Paused; stopped says so in Done', () => {
  const base = snap([photo('a')]);
  const view = jobsFromSnapshot({ ...base, jobs: [
    { ...newJob('e1', 'export', null, 4, 2), done: 1 },
    { ...newJob('b1', 'edit-best', null, 5, 1), done: 2, status: 'paused' },
    { ...newJob('e0', 'export', null, 4, 0), done: 2, status: 'stopped', endedAt: 9 },
  ] });
  const exporting = view.running.find((job) => job.id === 'e1')!;
  assert.equal(exporting.engineId, 'e1');
  assert.equal(exporting.canStop, true);
  assert.equal(exporting.canPause, false);
  const editing = view.running.find((job) => job.id === 'b1')!;
  assert.equal(editing.state, 'paused');
  assert.equal(editing.status, 'Paused');
  assert.equal(editing.canPause, true);
  assert.ok(view.receipts.find((r) => r.id === 'e0')!.notes.includes('Stopped by you'));
  // Work read from the photos (no engine job) has no Stop or Pause: nothing could act on it.
  const reading = jobsFromSnapshot(snap([photo('a'), photo('b', { stage: 'arriving' })])).running[0];
  assert.equal(reading.canStop, undefined);
});

test('jobs: "Editing your best" always offers Pause and Stop, even when worked out from the photos (owner, 2 Dec)', async () => {
  const { EDITING_ALL_JOB } = await import('../contract');
  const photos = [
    photo('a', { picked: true, edit: { ...photo('a').edit, status: 'ready' } }),
    photo('b', { picked: true, edit: { ...photo('b').edit, status: 'queued' } }),
  ];
  const running = jobsFromSnapshot(snap(photos)).running.find((job) => job.id === 'edit')!;
  assert.equal(running.engineId, EDITING_ALL_JOB, 'it has an id the engine answers to');
  assert.equal(running.canStop, true);
  assert.equal(running.canPause, true);
  const paused = jobsFromSnapshot({ ...snap(photos), editingPaused: true }).running.find((job) => job.id === 'edit')!;
  assert.equal(paused.state, 'paused', 'Pause shows as Resume');
  assert.equal(paused.status, 'Paused');
});
