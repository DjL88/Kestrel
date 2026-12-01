import assert from 'node:assert/strict';
import test from 'node:test';
import { liveShootStarted, withCameraLost, withFolderStatus, withTetherStatus } from '../../core/liveShoot';
import { liveShootJob, liveShootReceipt, liveShootStatus, withLiveShoot } from './liveShootJob';

const stop = () => undefined;

test('a USB shoot is named by its camera and says it is connected and waiting, with "Live" instead of a percentage', () => {
  const state = withFolderStatus(withTetherStatus(liveShootStarted('usb', 'Wedding', 'D:\\Wedding', 5), { camera: 'Nikon Z5_2', fetching: null }), { imported: 4, arriving: 0, problem: false });
  const job = liveShootJob(state, stop);
  assert.equal(job.title, 'Shoot tethered · Nikon Z5_2');
  assert.equal(job.status, 'Frames: 4 · Connected · waiting for the next shot');
  assert.equal(job.word, 'Live');
  assert.equal(job.total, 0, 'a shoot has no end, so nothing counts towards the overall bar between frames');
  assert.equal(job.onStop, stop);
});

test('a frame being fetched shows its name and how far along it is', () => {
  const state = withTetherStatus(liveShootStarted('usb', 'W', null, 0), { camera: 'Nikon Z5_2', fetching: { name: 'DSC_0007.NEF', received: 25, total: 100 } });
  const job = liveShootJob(state, stop);
  assert.match(job.status, /Fetching DSC_0007\.NEF/);
  assert.equal(job.word, '25%');
  assert.equal(job.state, 'running');
});

test('a lost camera says so with its reason; a lost folder says it is still looking', () => {
  const lost = withCameraLost(liveShootStarted('usb', 'W', null, 0), 'The camera stopped answering.');
  assert.match(liveShootStatus(lost), /Connection lost: The camera stopped answering\./);
  const folder = withFolderStatus(liveShootStarted('folder', 'Tether', null, 0), { imported: 0, arriving: 0, problem: true });
  assert.match(liveShootStatus(folder), /Still looking/);
});

test('camera Wi-Fi is named as such, and the receipt says how many frames and where they are', () => {
  const state = withFolderStatus(liveShootStarted('ftp', 'Inbox', 'C:\\Shoots\\Inbox', 77), { imported: 12, arriving: 0, problem: false });
  assert.equal(liveShootJob(state, stop).title, 'Shoot tethered · Camera Wi-Fi');
  const receipt = liveShootReceipt(state);
  assert.equal(receipt.title, 'Shoot tethered ended');
  assert.match(receipt.summary, /Frames: 12/);
  assert.deepEqual(receipt.notes, ['Frames are saved in C:\\Shoots\\Inbox']);
  assert.equal(receipt.reveal, 'C:\\Shoots\\Inbox');
  assert.equal(receipt.failed, false);
});

test('the live shoot goes first in the Jobs view and changes nothing when there is none', () => {
  const view = { running: [], receipts: [] };
  assert.equal(withLiveShoot(view, null, []), view);
  const job = liveShootJob(liveShootStarted('folder', 'F', null, 0), stop);
  assert.deepEqual(withLiveShoot(view, job, []).running.map((j) => j.id), ['live-shoot']);
});

test('a Wi-Fi link shoot is named by its camera and says it is connected, like USB', () => {
  const state = withTetherStatus(liveShootStarted('wifi', 'Wedding', 'D:\Wedding', 0), { camera: 'Nikon Z5_2', fetching: null });
  const job = liveShootJob(state, stop);
  assert.equal(job.title, 'Shoot tethered · Nikon Z5_2');
  assert.match(job.status, /Connected · waiting for the next shot/);
});
