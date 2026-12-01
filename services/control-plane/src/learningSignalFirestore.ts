/**
 * Firestore sink for the learning signal: `learning_consent/{subject}` and `learning_signals/{id}`.
 *
 * Auto-edit records (capability 'auto-edit') are kept under the account's pseudonym, one document per device record:
 * the id is sha256(subject:ref), so a newer version of the same record replaces the older one (latest wins). Each also
 * carries `cameraKey` ("nikon|z 8") for fine-tuning queries and `expireAt` for Firestore's TTL policy (24 months).
 * Query plan and indexes: services/control-plane/firestore/learning.indexes.json and the README runbook.
 * Wired in code only: production writes nothing until the owner approves (KCP_LEARNING_ENABLED=1, see wiring.ts).
 */
import { sha256Hex, uuid } from './crypto.ts';
import type { FirestoreLike } from './firestoreStore.ts';
import { AUTO_EDIT_RETENTION_DAYS, cameraKeyOf, type LearningRecord, type LearningSink } from './learningSignal.ts';

/** The day a record received on `receivedDay` expires (TTL field). */
export const expiryFor = (receivedDay: string) => new Date(Date.parse(`${receivedDay}T00:00:00Z`) + AUTO_EDIT_RETENTION_DAYS * 86_400_000);

export class FirestoreLearningSink implements LearningSink {
  constructor(private readonly db: FirestoreLike) {}
  async getConsent(subject: string) {
    const snap = await this.db.collection('learning_consent').doc(subject).get();
    return snap.exists && snap.data()!.consent === true;
  }
  async setConsent(subject: string, consent: boolean) { await this.db.collection('learning_consent').doc(subject).set({ subject, consent }); }
  async append(record: LearningRecord) {
    if (record.capability === 'auto-edit' && record.ref && record.context) {
      const id = sha256Hex(`${record.subject}:${record.ref}`);
      await this.db.collection('learning_signals').doc(id).set({
        ...stripUndefined(record), cameraKey: cameraKeyOf(record.context.camera), expireAt: expiryFor(record.receivedDay),
      });
      return;
    }
    await this.db.collection('learning_signals').doc(uuid()).set({ ...record });
  }
  async deleteBySubject(subject: string) {
    // The standing consent endpoint calls this on withdrawal. The legacy
    // signals, Kite44 shadows and any previously approved project/photo
    // policies must ALL be erased: otherwise re-opting in could silently
    // revive a formerly private family album. Every document is scoped by the
    // server-derived subject; other accounts' documents are never selected.
    // Read-only schema-level indexes (collection/subject) use equality queries.
    let total = 0;
    for (const collectionName of [
      'learning_signals',
      'kite44_shadow_signals',
      'kite44_project_policies',
      'kite44_photo_exclusions',
    ] as const) {
      for (;;) {
        const removed = await this.db.runTransaction(async (tx) => {
          const collection = this.db.collection(collectionName);
          const snap = await tx.get(collection.where('subject', '==', subject).limit(400));
          for (const d of snap.docs) tx.delete(collection.doc(d.id));
          return snap.size;
        });
        total += removed;
        if (removed < 400) break;
      }
    }
    return total;
  }
}

/** Firestore refuses `undefined`: optional fields that are absent are left out. */
function stripUndefined<T extends object>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
