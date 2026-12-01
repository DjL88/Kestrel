/**
 * This device's side of per-photo choices across devices (Pro): reads the engine's own records (engine/persistence.ts)
 * to send what changed, and writes another device's newer choices into them. Remembers per project what it last sent or
 * applied (IndexedDB `inflight-v3-sync`), so only changes go and a newer choice here is never overwritten.
 *
 * The open project is never written to here: the engine holds its photos in memory and would write over them, so
 * another device's choices for it arrive the next time it is opened.
 */
import { photoKey } from '../engine/helpers';
import type { PersistedPhoto } from '../engine/helpers';
import { indexedDbBackend, openPhotoStore, type KeyValueBackend, type PhotoStore } from '../engine/persistence';
import type { V3FileLocation } from '../engine/locations';
import type { SyncPhoto } from '../../core/accountSync';
import { applyRemotePhoto, photoToSend, syncKeyOf, toSyncFields, type SentPhoto } from './accountSyncPhotos';

type Sent = Record<string, SentPhoto>;

export interface PhotoSyncStore {
  /** The project's photos whose choices changed since last sent, and a commit that remembers them as sent. */
  collect(projectId: string, files: readonly V3FileLocation[], now: number): Promise<{ photos: SyncPhoto[]; commit(): Promise<void> }>;
  /** Another device's choices written into this device's records (fields newer there only). Returns how many photos changed. */
  apply(projectId: string, files: readonly V3FileLocation[], remote: readonly SyncPhoto[]): Promise<number>;
}

export function openPhotoSyncStore(
  photos: Pick<PhotoStore, 'read' | 'write'> = openPhotoStore(),
  sentBackend: KeyValueBackend | null = indexedDbBackend('inflight-v3-sync', 'sent'),
): PhotoSyncStore {
  const memory = new Map<string, Sent>();
  const readSent = async (projectId: string): Promise<Sent> => {
    if (memory.has(projectId)) return memory.get(projectId)!;
    let value: Sent = {};
    try { const stored = await sentBackend?.get(projectId); if (stored && typeof stored === 'object') value = stored as Sent; } catch { /* start afresh */ }
    memory.set(projectId, value);
    return value;
  };
  const writeSent = async (projectId: string, value: Sent) => {
    memory.set(projectId, value);
    try { await sentBackend?.put(projectId, value); } catch { /* sent again next time: harmless, the server merges */ }
  };
  return {
    async collect(projectId, files, now) {
      const sent = await readSent(projectId);
      const next: Sent = { ...sent };
      const out: SyncPhoto[] = [];
      for (const file of files) {
        const engineKey = photoKey(file);
        const record = await photos.read(engineKey).catch(() => null);
        if (!record) continue;
        const key = syncKeyOf(engineKey);
        const change = photoToSend(key, toSyncFields(record), sent[key], now);
        if (!change) continue;
        out.push(change.photo);
        next[key] = change.remember;
      }
      return { photos: out, commit: () => writeSent(projectId, next) };
    },
    async apply(projectId, files, remote) {
      const byKey = new Map(files.map((file) => [syncKeyOf(photoKey(file)), photoKey(file)]));
      const sent = { ...(await readSent(projectId)) };
      let changed = 0;
      for (const photo of remote) {
        const engineKey = byKey.get(photo.key);
        if (!engineKey) continue; // a photo this device has not got: nothing to write it to
        const local: PersistedPhoto | null = await photos.read(engineKey).catch(() => null);
        const { record, remember } = applyRemotePhoto(local, photo, sent[photo.key]);
        sent[photo.key] = remember;
        if (record) { photos.write(engineKey, record); changed += 1; }
      }
      await writeSent(projectId, sent);
      return changed;
    },
  };
}
