/**
 * Firestore store for the Styles Library (styleLibrary.ts): one document per shared style in `style_library/{id}`,
 * with `subject` (the sharer's pseudonym), `status` and the style's numbers. Equality queries only (status, subject),
 * so the default single-field indexes serve them. Wired in code only: nothing is written until the owner approves the
 * deploy (KCP_STYLE_LIBRARY_ENABLED=1, wiring.ts).
 */
import type { FirestoreLike, FsData } from './firestoreStore.ts';
import type { LibraryEntry, LibraryStatus, StyleLibraryStore } from './styleLibrary.ts';

const COLLECTION = 'style_library';
/** Firestore refuses `undefined`: optional fields that are absent are left out. */
const plain = <T,>(value: T): FsData => JSON.parse(JSON.stringify(value)) as FsData;
const toEntry = (d: FsData | undefined): LibraryEntry | null => (d && typeof d.id === 'string' ? (d as unknown as LibraryEntry) : null);

export class FirestoreStyleLibrary implements StyleLibraryStore {
  constructor(private readonly db: FirestoreLike) {}
  private col() { return this.db.collection(COLLECTION); }
  async add(entry: LibraryEntry) { await this.col().doc(entry.id).create(plain(entry)); }
  async bySubject(subject: string) {
    const snap = await this.col().where('subject', '==', subject).limit(100).get();
    return snap.docs.map((d) => toEntry(d.data())).filter((e): e is LibraryEntry => e !== null);
  }
  async byStatus(status: LibraryStatus, limit: number) {
    const snap = await this.col().where('status', '==', status).limit(limit).get();
    return snap.docs.map((d) => toEntry(d.data())).filter((e): e is LibraryEntry => e !== null);
  }
  async get(id: string) {
    const snap = await this.col().doc(id).get();
    return snap.exists ? toEntry(snap.data()) : null;
  }
  async review(id: string, status: Exclude<LibraryStatus, 'pending'>, day: string) {
    return this.db.runTransaction(async (tx) => {
      const ref = this.col().doc(id);
      const snap = await tx.get(ref);
      if (!snap.exists) return false;
      tx.update(ref, { status, reviewedDay: day });
      return true;
    });
  }
  async remove(subject: string, id: string) {
    return this.db.runTransaction(async (tx) => {
      const ref = this.col().doc(id);
      const snap = await tx.get(ref);
      if (!snap.exists || snap.data()?.subject !== subject) return false;
      tx.delete(ref);
      return true;
    });
  }
  async removeAll(subject: string) {
    let total = 0;
    for (;;) {
      const removed = await this.db.runTransaction(async (tx) => {
        const snap = await tx.get(this.col().where('subject', '==', subject).limit(400));
        for (const d of snap.docs) tx.delete(this.col().doc(d.id));
        return snap.size;
      });
      total += removed;
      if (removed < 400) break;
    }
    return total;
  }
}
