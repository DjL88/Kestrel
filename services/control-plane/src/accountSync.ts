/**
 * "Your drives and projects on your other devices" (owner, 1 Dec 2026): a Pro feature, behind the admin switch
 * `account-sync` (off in production until plans go live). One small record per account, cleaned by the shared rules in
 * src/core/accountSync.ts: connected drives and Copy to destinations, each project's title, counts and photo locations,
 * and per photo its stars, pick, subject and slider recipe. Never passwords, tokens, keys, photos, previews or covers.
 *
 * Firestore, flat and keyed by account, so one query finds everything for "Stop syncing and delete", export and
 * account deletion: `account_sync/{account}` (drives and Copy to), `account_sync_projects/{account|project}`,
 * `account_sync_photos/{account|project|key}`. Equality filters only (no composite index needed).
 */
import {
  mergePhoto, photoChangedAt, sanitisePhoto, sanitiseProject, sanitiseSetup, SYNC_LIMITS, type SyncPhoto, type SyncProject, type SyncSetup,
} from '../../../src/core/accountSync.ts';
import { docId, type FirestoreLike, type FsData, type FsDocRef } from './firestoreStore.ts';

const C = { setup: 'account_sync', projects: 'account_sync_projects', photos: 'account_sync_photos' } as const;
const clean = (v: object): FsData => JSON.parse(JSON.stringify(v)) as FsData;
/** Writes per transaction stay well under Firestore's limit of 500. */
const BATCH = 200;

export class SyncRefusal extends Error { constructor(readonly status: number, readonly code: string, message: string) { super(message); } }

export class AccountSyncStore {
  constructor(private readonly db: FirestoreLike, private readonly now: () => number = Date.now) {}

  async setup(accountId: string): Promise<SyncSetup | null> {
    const snap = await this.db.collection(C.setup).doc(accountId).get();
    return snap.exists ? (snap.data()!.setup as unknown as SyncSetup) : null;
  }

  async putSetup(accountId: string, raw: unknown): Promise<SyncSetup> {
    const setup = sanitiseSetup(raw, this.now());
    await this.db.collection(C.setup).doc(accountId).set(clean({ accountId, setup }));
    return setup;
  }

  async projects(accountId: string): Promise<SyncProject[]> {
    const snap = await this.db.collection(C.projects).where('accountId', '==', accountId).get();
    return snap.docs.map((doc) => doc.data()!.project as unknown as SyncProject).sort((a, b) => b.lastUpdatedAt - a.lastUpdatedAt);
  }

  async putProject(accountId: string, raw: unknown): Promise<SyncProject> {
    const project = sanitiseProject(raw, this.now());
    if (!project) throw new SyncRefusal(400, 'BAD_PROJECT', 'That project could not be read. Nothing was changed.');
    const ref = this.db.collection(C.projects).doc(docId(accountId, project.id));
    if (!(await ref.get()).exists) {
      const count = await this.db.collection(C.projects).where('accountId', '==', accountId).count().get();
      if (count.data().count >= SYNC_LIMITS.projects) throw new SyncRefusal(409, 'TOO_MANY_PROJECTS', `Up to ${SYNC_LIMITS.projects} projects are kept. Remove one first.`);
    }
    await ref.set(clean({ accountId, projectId: project.id, project }));
    return project;
  }

  /** Photos of one project changed after `sinceMs` (0 for all). */
  async photos(accountId: string, projectId: string, sinceMs = 0): Promise<SyncPhoto[]> {
    const snap = await this.db.collection(C.photos).where('accountId', '==', accountId).where('projectId', '==', projectId).get();
    return snap.docs.map((doc) => doc.data()!.photo as unknown as SyncPhoto).filter((photo) => photoChangedAt(photo) > sinceMs);
  }

  /** Merge a device's photos into what is kept, field by field (later change wins). Returns what is kept now. */
  async mergePhotos(accountId: string, projectId: string, raw: unknown[]): Promise<SyncPhoto[]> {
    if (!(await this.db.collection(C.projects).doc(docId(accountId, projectId)).get()).exists) {
      throw new SyncRefusal(404, 'NO_PROJECT', 'That project is not kept with this account yet. Send the project first.');
    }
    const incoming = raw.slice(0, SYNC_LIMITS.photosPerRequest).map(sanitisePhoto).filter((p): p is SyncPhoto => p !== null);
    const out: SyncPhoto[] = [];
    for (let at = 0; at < incoming.length; at += BATCH) {
      const slice = incoming.slice(at, at + BATCH);
      const merged = await this.db.runTransaction(async (tx) => {
        const refs = slice.map((photo) => this.db.collection(C.photos).doc(docId(accountId, projectId, photo.key)));
        const kept = await Promise.all(refs.map((ref) => tx.get(ref)));
        return slice.map((photo, i) => {
          const result = mergePhoto(kept[i].exists ? (kept[i].data()!.photo as unknown as SyncPhoto) : null, photo);
          tx.set(refs[i], clean({ accountId, projectId, key: photo.key, photo: result }));
          return result;
        });
      });
      out.push(...merged);
    }
    return out;
  }

  async deleteProject(accountId: string, projectId: string): Promise<number> {
    const photos = await this.db.collection(C.photos).where('accountId', '==', accountId).where('projectId', '==', projectId).get();
    const refs = photos.docs.map((doc) => this.db.collection(C.photos).doc(doc.id));
    refs.push(this.db.collection(C.projects).doc(docId(accountId, projectId)));
    await this.remove(refs);
    return refs.length - 1;
  }

  /** "Stop syncing and delete", and account deletion: everything kept for this account. Returns how many records went. */
  async forget(accountId: string): Promise<number> {
    const refs: FsDocRef[] = [];
    for (const name of [C.projects, C.photos]) {
      const snap = await this.db.collection(name).where('accountId', '==', accountId).get();
      refs.push(...snap.docs.map((doc) => this.db.collection(name).doc(doc.id)));
    }
    const setup = this.db.collection(C.setup).doc(accountId);
    if ((await setup.get()).exists) refs.push(setup);
    await this.remove(refs);
    return refs.length;
  }

  /** "Download my data": everything kept, as it is kept. */
  async export(accountId: string): Promise<{ setup: SyncSetup | null; projects: (SyncProject & { photos: SyncPhoto[] })[] }> {
    const projects = await this.projects(accountId);
    return { setup: await this.setup(accountId), projects: await Promise.all(projects.map(async (p) => ({ ...p, photos: await this.photos(accountId, p.id) }))) };
  }

  private async remove(refs: FsDocRef[]) {
    for (let at = 0; at < refs.length; at += BATCH) {
      const slice = refs.slice(at, at + BATCH);
      await this.db.runTransaction(async (tx) => { for (const ref of slice) tx.delete(ref); });
    }
  }
}
