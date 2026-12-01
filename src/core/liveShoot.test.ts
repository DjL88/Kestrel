import assert from 'node:assert/strict';
import test from 'node:test';
import { latestFrame, liveShootStarted, shouldFollow, withCameraLost, withFolderStatus, withTetherStatus } from './liveShoot';

const usb = () => liveShootStarted('usb', 'Wedding', 'D:/Wedding', 1000);

test('a live shoot starts as connecting, then waits for the next shot once the folder is looked at', () => {
  const state = usb();
  assert.equal(state.connection, 'starting');
  const looked = withFolderStatus(state, { imported: 0, arriving: 0, problem: false });
  assert.equal(looked.connection, 'waiting');
});

test('a frame being fetched over USB or still arriving in the folder is "receiving", and the count only goes up', () => {
  let state = withTetherStatus(usb(), { camera: 'Nikon Z5_2', fetching: { name: 'DSC_0001.NEF', received: 10, total: 100 } });
  assert.equal(state.connection, 'receiving');
  assert.equal(state.camera, 'Nikon Z5_2');
  state = withTetherStatus(state, { camera: 'Nikon Z5_2', fetching: null });
  state = withFolderStatus(state, { imported: 0, arriving: 1, problem: false });
  assert.equal(state.connection, 'receiving');
  state = withFolderStatus(state, { imported: 1, arriving: 0, problem: false });
  assert.equal(state.connection, 'waiting');
  assert.equal(state.frames, 1);
  // A later look that counts fewer (a restart of the watch) never makes frames disappear from the count.
  assert.equal(withFolderStatus(state, { imported: 0, arriving: 0, problem: false }).frames, 1);
});

test('a camera that goes away is "lost" with its reason, and stays lost while the folder is fine, until it reports again', () => {
  let state = withCameraLost(withFolderStatus(usb(), { imported: 3, arriving: 0, problem: false }), 'The camera stopped answering.');
  assert.equal(state.connection, 'lost');
  assert.equal(state.lostReason, 'The camera stopped answering.');
  state = withFolderStatus(state, { imported: 3, arriving: 0, problem: false });
  assert.equal(state.connection, 'lost', 'the folder being fine does not hide a lost camera');
  state = withTetherStatus(state, { camera: 'Nikon Z5_2', fetching: null });
  assert.equal(state.connection, 'waiting');
  assert.equal(state.lostReason, null);
});

test('a folder that cannot be reached is "lost" without a camera reason, and the shoot carries on when it is back', () => {
  const folder = liveShootStarted('folder', 'Tether', null, 0);
  const gone = withFolderStatus(folder, { imported: 2, arriving: 0, problem: true });
  assert.equal(gone.connection, 'lost');
  assert.equal(gone.lostReason, null);
  assert.equal(withFolderStatus(gone, { imported: 2, arriving: 0, problem: false }).connection, 'waiting');
});

test('the newest frame is the last photo with the last name the shoot added (an older photo of the same name is passed over)', () => {
  const photos = [{ id: 'old', name: 'DSC_0002.NEF' }, { id: 'a', name: 'DSC_0001.NEF' }, { id: 'b', name: 'DSC_0002.NEF' }];
  assert.equal(latestFrame(photos, ['DSC_0001.NEF', 'DSC_0002.NEF']), 'b');
  assert.equal(latestFrame(photos, ['DSC_0001.NEF']), 'a');
  // A frame not in the photos yet (still being read): the one before it.
  assert.equal(latestFrame(photos, ['DSC_0001.NEF', 'DSC_0003.NEF']), 'a');
  assert.equal(latestFrame(photos, []), null);
});

test('Choose follows the newest frame only while the person is on the newest one (or none)', () => {
  assert.equal(shouldFollow(null, null), true);
  assert.equal(shouldFollow('b', 'b'), true);
  assert.equal(shouldFollow('a', 'b'), false, 'someone looking back at an earlier frame is never pulled away');
});
