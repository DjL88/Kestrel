import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryLearningSink, type LearningSink } from '../src/learningSignal.ts';
import { FirestoreLearningSink } from '../src/learningSignalFirestore.ts';
import { MemoryFirestore } from './memoryFirestore.ts';
import type { FirestoreLike } from '../src/firestoreStore.ts';

const rec = (subject: string) => ({ subject, receivedDay: '2026-11-22', source: 'gemini' as const, capability: 'exposure' as const, action: 'accepted' as const, proposal: { exposure: 0.1 }, final: { exposure: 0.1 }, appVersion: '26.11.2' });
for (const [name, make] of [['memory', () => new MemoryLearningSink()], ['firestore', () => new FirestoreLearningSink(new MemoryFirestore())]] as Array<[string, () => LearningSink]>) {
  test(`${name}: consent flag, append, delete-by-subject`, async () => {
    const s = make();
    assert.equal(await s.getConsent('a'), false);
    await s.setConsent('a', true); assert.equal(await s.getConsent('a'), true);
    await s.append(rec('a')); await s.append(rec('a')); await s.append(rec('b'));
    assert.equal(await s.deleteBySubject('a'), 2);
    assert.equal(await s.deleteBySubject('a'), 0);
    assert.equal(await s.deleteBySubject('b'), 1);
    await s.setConsent('a', false); assert.equal(await s.getConsent('a'), false);
  });
}

/** The Firestore emulator when FIRESTORE_EMULATOR_HOST is set (npm run test:emulator), else the in-memory fake. */
async function learningDb(): Promise<FirestoreLike> {
  if (!process.env.FIRESTORE_EMULATOR_HOST) return new MemoryFirestore();
  const { Firestore } = await import('@google-cloud/firestore');
  return new Firestore({ projectId: `kestrel-learning-${process.pid}` }) as unknown as FirestoreLike;
}

test(`firestore${process.env.FIRESTORE_EMULATOR_HOST ? ' (emulator)' : ''}: auto-edit records are keyed by pseudonym and device ref (latest wins), carry cameraKey and a 24-month expiry, and are deleted with the subject`, async () => {
  const db = await learningDb();
  const s = new FirestoreLearningSink(db);
  const auto = (subject: string, ref: string, exposure: number) => ({
    subject, receivedDay: '2026-11-30', source: 'on-device' as const, capability: 'auto-edit' as const, action: 'edited' as const,
    proposal: { exposure: 0.2 }, final: { exposure }, appVersion: '26.12.0', ref,
    context: { camera: { make: 'Nikon', model: 'Z 8' }, lens: null, iso: 3200 as const, shutter: null, subjectKind: 'bird' as const, scene: null, backdrop: 'open-sky' as const, strength: 1, tuning: null },
  });
  await s.append(auto('a', '0123456789abcdef', 0.5));
  await s.append(auto('a', '0123456789abcdef', 0.6));
  await s.append(auto('a', 'fedcba9876543210', 0.1));
  await s.append(auto('b', '0123456789abcdef', 0.3));
  const snap = await db.collection('learning_signals').where('subject', '==', 'a').get();
  assert.equal(snap.size, 2);
  const doc = snap.docs.map((d) => d.data()!).find((d) => d.ref === '0123456789abcdef')!;
  assert.deepEqual(doc.final, { exposure: 0.6 });
  assert.equal(doc.cameraKey, 'nikon|z 8');
  const expiry = doc.expireAt as Date | { toDate(): Date };
  assert.equal((expiry instanceof Date ? expiry : expiry.toDate()).toISOString().slice(0, 10), '2028-11-29');
  const byCamera = await db.collection('learning_signals').where('cameraKey', '==', 'nikon|z 8').get();
  assert.equal(byCamera.size, 3);
  assert.equal(await s.deleteBySubject('a'), 2);
  assert.equal(await s.deleteBySubject('b'), 1);
});
