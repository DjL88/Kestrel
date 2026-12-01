/** Per-photo choices across devices (Pro): mapping, what changed, and never overwriting a newer choice here. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { applyRemotePhoto, photoToSend, syncKeyOf, toSyncFields } from './accountSyncPhotos';
import { sanitisePhoto } from '../../core/accountSync';
import type { PersistedPhoto } from '../engine/helpers';

const record = (extra: Partial<PersistedPhoto> = {}): PersistedPhoto => ({ decision: null, rating: 0, picked: false, recipe: null, strength: 1, ...extra });

test('the key sent is a hash of the engine key, never the file name, and the server accepts it', () => {
  const key = syncKeyOf('DSC_0001.NEF|30000000|1700000000000');
  assert.equal(key, createHash('sha256').update('DSC_0001.NEF|30000000|1700000000000').digest('hex'));
  assert.doesNotMatch(key, /DSC/);
  assert.ok(sanitisePhoto({ key, at: {} }));
});

test('only stars, pick or reject, the subject and plain slider numbers go; curves, masks and the auto recipe stay here', () => {
  const fields = toSyncFields(record({ rating: 4, picked: true, decision: 'keep', subjectName: ' Puffin ', strength: 0.7,
    manual: { exposure: 0.3, curve: [[0, 0], [1, 1]] as never, masks: [{ kind: 'subject' }] as never }, recipe: { exposure: 1 } as never }));
  assert.deepEqual(fields, { stars: 4, pick: 'pick', subject: 'Puffin', recipe: { exposure: 0.3, strength: 0.7 } });
  assert.deepEqual(toSyncFields(record({ decision: 'reject' })), { stars: null, pick: 'reject', subject: null, recipe: null });
});

test('sending: the first time only what is set; afterwards only fields that changed, each stamped when it changed', () => {
  const first = photoToSend('k'.repeat(64), { stars: 3, pick: null, subject: null, recipe: null }, undefined, 100)!;
  assert.deepEqual(first.photo.at, { stars: 100 });
  assert.equal(photoToSend('k'.repeat(64), first.remember.fields, first.remember, 200), null);
  const second = photoToSend('k'.repeat(64), { stars: 3, pick: 'pick', subject: null, recipe: null }, first.remember, 300)!;
  assert.deepEqual(second.photo.at, { stars: 100, pick: 300 });
});

test('applying: another device\'s later choice arrives; a newer choice made here is never overwritten; own curves stay', () => {
  const local = record({ rating: 2, manual: { exposure: 0.1, curve: [[0, 0], [1, 1]] as never } });
  const sent = { fields: toSyncFields(local), at: { stars: 500, recipe: 100 } };
  const remote = sanitisePhoto({ key: 'k'.repeat(64), stars: 5, pick: 'pick', subject: 'Gannet', recipe: { exposure: 0.6, strength: 0.5 }, at: { stars: 400, pick: 600, subject: 600, recipe: 600 } })!;
  const { record: next, remember } = applyRemotePhoto(local, remote, sent);
  assert.equal(next!.rating, 2, 'stars changed here at 500, later than there at 400');
  assert.equal(next!.picked, true);
  assert.equal(next!.decision, 'keep');
  assert.equal(next!.subjectName, 'Gannet');
  assert.deepEqual(next!.manual, { curve: [[0, 0], [1, 1]], exposure: 0.6 });
  assert.equal(next!.strength, 0.5);
  assert.deepEqual(remember.at, { stars: 500, pick: 600, subject: 600, recipe: 600 });
  // The same again: nothing changes.
  assert.equal(applyRemotePhoto(next, remote, remember).record, null);
});
