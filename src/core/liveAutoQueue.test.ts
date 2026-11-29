import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_EDIT } from './photoEdits';
import type { PhotoFrame } from './types';
import {
  freshImportKeys, interleaveAllowed, LIVE_AUTO_PRIORITY_AFTER, LIVE_AUTO_PRIORITY_IMPORTING, liveAutoPriority, nextLiveAuto, onScreenNow,
} from './liveAutoQueue';

const frame = (id: string, extra: Partial<PhotoFrame> = {}, exif: Partial<PhotoFrame['exif']> = {}): PhotoFrame =>
  ({ id, stableKey: `key-${id}`, filename: `${id}.jpg`, sequenceIndex: Number(id.replace(/\D/g, '')) || 0, decision: 'unreviewed', exif, ...extra }) as unknown as PhotoFrame;
const keys = (...frames: PhotoFrame[]) => new Set(frames.map((entry) => entry.stableKey));

test('never picks a set-aside, edited, removed, hidden-partner or edited-elsewhere photo', () => {
  const frames = [
    frame('p1', { decision: 'reject' }),
    frame('p2', { edit: { ...DEFAULT_EDIT, exposure: 1 } }),
    frame('p3', { removedAt: 0 }),
    frame('p4'),
    frame('p5', {}, { editStatus: { kind: 'edited-elsewhere' } } as never),
    frame('p6', {}, { rejectedByMetadata: true } as never),
    frame('p7', { editHistory: { steps: [{}], cursor: 1 } } as never),
  ];
  const pick = nextLiveAuto(frames, keys(...frames), { hidden: (entry) => entry.id === 'p4' });
  assert.equal(pick.next, undefined);
  assert.deepEqual(pick.editedElsewhere, ['key-p5'], 'counted for the summary, never edited');
});

test('only photos fed to the queue are picked, and one not shown in the project yet is counted as still to come', () => {
  const frames = [frame('p1'), frame('p2'), frame('p3')];
  assert.equal(nextLiveAuto(frames, new Set(['key-p2'])).next?.id, 'p2');
  assert.equal(nextLiveAuto(frames, new Set()).next, undefined);
  const pick = nextLiveAuto(frames, new Set(['key-p9', 'key-p1']), { onScreen: () => true });
  assert.equal(pick.next, undefined);
  assert.equal(pick.missing, 1, 'p9 was committed by the import but is not in the project yet');
  assert.equal(nextLiveAuto([frame('p1', { removedAt: 2 })], new Set(['key-p1'])).missing, 0, 'removed is not missing');
});

test('best first from the live photos: a photo starred or flagged after it arrived moves ahead', () => {
  const frames = [frame('p1'), frame('p2'), frame('p3')];
  const pending = keys(...frames);
  assert.equal(nextLiveAuto(frames, pending).next?.id, 'p1', 'capture order when nothing is rated');
  const flagged = frames.map((entry) => (entry.id === 'p3' ? { ...entry, decision: 'keep' as const } : entry));
  assert.equal(nextLiveAuto(flagged, pending).next?.id, 'p3', 'a flag made during the import counts');
  const starred = flagged.map((entry) => (entry.id === 'p2' ? { ...entry, rating: 4 } : entry));
  assert.equal(nextLiveAuto(starred, pending).next?.id, 'p2', 'stars come before a flag');
});

test('the photo on screen and the selected photos are left to the person and the open-photo check', () => {
  const frames = [frame('p1'), frame('p2'), frame('p3')];
  const state = { selectedFrameId: 'p1', frames };
  const pick = nextLiveAuto(frames, keys(...frames), { onScreen: (entry) => onScreenNow(state, entry.id, ['p2']) });
  assert.equal(pick.next?.id, 'p3');
  assert.deepEqual(pick.onScreen, ['key-p1', 'key-p2'], 'they wait, and are known, so the queue can count them if it ends first');
  assert.equal(onScreenNow({ selectedFrameId: null, frames }, 'p1'), true, 'with nothing selected the first photo is on screen');
  assert.equal(onScreenNow({ selectedFrameId: null, frames: [{ ...frames[0], removedAt: 1 }, frames[1]] }, 'p2'), true);
  assert.equal(onScreenNow(state, 'p3', ['p2']), false);
});

test('a photo brought back after removal is matched by its stable key, not its id', () => {
  // appendProjectPhotos keeps the removed photo's id when it comes back; only the stable key is the same as the import's.
  const revived = frame('old-7', { stableKey: 'key-new-7', decision: 'unreviewed' });
  assert.equal(nextLiveAuto([revived], new Set(['key-new-7'])).next?.id, 'old-7');
  assert.equal(nextLiveAuto([{ ...revived, removedAt: 3 }], new Set(['key-new-7'])).next, undefined, 'still removed: never');
});

test('the share: the first check starts at once, the next waits until the import has had its time', () => {
  assert.equal(interleaveAllowed({ importBusyMs: 0, autoBusyMs: 0 }), true, 'nothing banked: the first starts');
  // One 5 s check during an import: at 15% the import needs about 28.3 s of its own before the next.
  assert.equal(interleaveAllowed({ importBusyMs: 20_000, autoBusyMs: 5_000 }), false);
  assert.equal(interleaveAllowed({ importBusyMs: 28_000, autoBusyMs: 5_000 }), false);
  assert.equal(interleaveAllowed({ importBusyMs: 28_400, autoBusyMs: 5_000 }), true);
  assert.equal(interleaveAllowed({ importBusyMs: 10_000, autoBusyMs: 5_000, share: 0.5 }), true);
  assert.equal(interleaveAllowed({ importBusyMs: 10_000, autoBusyMs: 0, share: 0 }), false, 'no share, no interleaving');
  assert.equal(interleaveAllowed({ importBusyMs: Number.NaN, autoBusyMs: 0 }), false, 'an unreadable measure is a no');
});

test('the priority is between the import and the person\'s own work, never tied with it, and low once the import ends', () => {
  assert.ok(LIVE_AUTO_PRIORITY_IMPORTING > 11 && LIVE_AUTO_PRIORITY_IMPORTING < 12);
  assert.equal(liveAutoPriority({ importing: true, importBusyMs: 0, autoBusyMs: 0 }), LIVE_AUTO_PRIORITY_IMPORTING);
  assert.equal(liveAutoPriority({ importing: true, importBusyMs: 1_000, autoBusyMs: 5_000 }), null, 'wait for the import');
  assert.equal(liveAutoPriority({ importing: false, importBusyMs: 1_000, autoBusyMs: 5_000 }), LIVE_AUTO_PRIORITY_AFTER);
  assert.ok(LIVE_AUTO_PRIORITY_AFTER < 5, 'after the import, Auto pick (5) still runs first');
});

test('re-importing a folder: a photo the project already had is never fed, one brought back or new is', () => {
  const project = [frame('old-1'), frame('old-2', { removedAt: 5 })];
  const added = new Set<string>();
  // The import reads old-1 again (already live), old-2 (removed: brought back) and a new photo.
  assert.deepEqual(freshImportKeys([{ stableKey: 'key-old-1' }, { stableKey: 'key-old-2' }, { stableKey: 'key-n3' }], project, added), ['key-old-2', 'key-n3']);
  // A later group, after the first one reached the project: the keys this import added still count as this import's.
  const after = [...project, frame('n3')];
  assert.deepEqual(freshImportKeys([{ stableKey: 'key-n3' }, { stableKey: 'key-old-1' }], after, added), ['key-n3']);
  // The project not open: nothing to compare with, so the import's own list stands.
  assert.deepEqual(freshImportKeys([{ stableKey: 'key-n4' }], null, added), ['key-n4']);
});

test('a photo waiting for its original to be checked is passed over, not counted, and picked once it may go', () => {
  const frames = [frame('p1'), frame('p2')];
  const waiting = (entry: PhotoFrame) => entry.id === 'p1';
  const pick = nextLiveAuto(frames, keys(...frames), { waiting });
  assert.equal(pick.next?.id, 'p2');
  assert.deepEqual([pick.onScreen, pick.editedElsewhere, pick.missing], [[], [], 0]);
  assert.equal(nextLiveAuto([frames[0]], keys(frames[0]), { waiting }).next, undefined);
  assert.equal(nextLiveAuto([frames[0]], keys(frames[0]), { waiting: () => false }).next?.id, 'p1');
});

