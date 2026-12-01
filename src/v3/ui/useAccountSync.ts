/**
 * Drives and projects on other devices (Pro), in the app: while the person is signed in and has switched it on in
 * Settings › Account, changes to the connected drives and to projects wait in the outbox and are sent a few seconds later
 * (or when the app is back online); what is kept with the account is fetched on start, when the app comes back to the
 * front and when it comes back online, and projects from other devices join Projects home with their photo locations.
 * Signed out or switched off, nothing is sent or fetched.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { photoSourcesVersion, subscribePhotoSources } from '../../providers/cloudPhotoSources';
import { nasPlace } from '../../providers/nasSource';
import {
  flushSync, lastSynced, pullPhotos, pullSync, queueSync, setSyncOn, stopSyncAndDelete, syncOn, syncPossible, type SyncStanding,
} from '../../providers/accountSyncClient';
import { openLocationStore } from '../engine/persistence';
import { openPhotoSyncStore } from './accountSyncPhotoStore';
import { deviceName, locationsFromSync, setupDrives, toSyncProject } from './accountSyncRules';
import { DRIVES } from './addSources';
import { useDriveStates } from './DrivesSection';
import type { useProjects } from './useProjects';

const SEND_AFTER_MS = 4_000;
const DEVICE_KEY = 'inflight.v3.deviceName';
const thisDevice = () => { let chosen: string | null = null; try { chosen = localStorage.getItem(DEVICE_KEY); } catch { /* default name */ } return deviceName(typeof navigator === 'undefined' ? '' : navigator.userAgent, chosen); };

const FETCHED_KEY = 'inflight.v3.sync.fetched';
const readFetched = (): Record<string, number> => { try { const v = JSON.parse(localStorage.getItem(FETCHED_KEY) ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const writeFetched = (value: Record<string, number>) => { try { localStorage.setItem(FETCHED_KEY, JSON.stringify(value)); } catch { /* fetched again next time */ } };

export interface AccountSyncView {
  /** Hidden: signed out, no server, or not offered there. Otherwise where the account stands. */
  standing: SyncStanding | 'hidden';
  on: boolean;
  last: number | null;
  setOn(on: boolean): void;
  stopAndDelete(): Promise<'ok' | 'signedOut' | 'failed'>;
}

export function useAccountSync({ signedIn, online, projects }: { signedIn: boolean; online: boolean; projects: ReturnType<typeof useProjects> }): AccountSyncView {
  const [on, setOnState] = useState(syncOn);
  const [standing, setStanding] = useState<SyncStanding | 'hidden'>('hidden');
  const [last, setLast] = useState(lastSynced);
  const states = useDriveStates();
  const drivesVersion = useSyncExternalStore(subscribePhotoSources, photoSourcesVersion, photoSourcesVersion);
  const store = useMemo(() => openLocationStore(), []);
  const photoSync = useMemo(() => openPhotoSyncStore(), []);
  const latest = useRef(projects);
  latest.current = projects;
  const sentAt = useRef(new Map<string, number>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const connected = DRIVES.filter((kind) => states[kind] === 'signedIn');
  const build = useMemo(() => ({
    setup: () => ({ drives: setupDrives(connected, nasPlace()), copyTo: [] }),
    project: async (id: string) => {
      const record = latest.current.state.projects.find((p) => p.id === id);
      if (!record) return null;
      return toSyncProject(record, (await store.read(id)).files, thisDevice(), Date.now());
    },
    // Each photo's stars, pick, subject and plain slider changes, only those that changed since last sent.
    photos: async (id: string) => photoSync.collect(id, (await store.read(id)).files, Date.now()),
  }), [connected.join(','), store, photoSync]);

  const send = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void flushSync(build).then((result) => {
        if (result === 'sent') setLast(lastSynced());
        if (result === 'notPro' || result === 'unavailable' || result === 'signedOut') setStanding(result);
      });
    }, SEND_AFTER_MS);
  }, [build]);

  const pull = useCallback(async () => {
    if (!signedIn || !syncPossible()) { setStanding('hidden'); return; }
    const { standing: now, pulled } = await pullSync();
    setStanding(now === 'unavailable' || now === 'signedOut' ? 'hidden' : now);
    if (!pulled || !syncOn()) return;
    const arrived = latest.current.join(pulled.projects);
    for (const project of arrived) store.write(project.id, { files: locationsFromSync(project), dropped: [] });
    for (const project of pulled.projects) sentAt.current.set(project.id, project.lastUpdatedAt);
    // Other devices' photo choices, for every project but the open one (the engine holds that one in memory; its
    // choices arrive the next time it is opened). Only what changed since the last fetch.
    const fetched = readFetched();
    for (const project of pulled.projects) {
      if (project.id === latest.current.state.activeId) continue;
      const since = fetched[project.id] ?? 0;
      const photos = await pullPhotos(project.id, since);
      if (!photos) continue;
      if (photos.length) await photoSync.apply(project.id, (await store.read(project.id)).files, photos);
      fetched[project.id] = Math.max(since, ...photos.map((photo) => Math.max(0, ...Object.values(photo.at).map((t) => t ?? 0))));
    }
    writeFetched(fetched);
  }, [signedIn, store, photoSync]);

  // Where the account stands, and what is kept: on sign-in, back online, and back to the front.
  useEffect(() => { void pull(); }, [pull, online]);
  useEffect(() => {
    const front = () => {
      if (document.visibilityState === 'visible') { void pull(); return; }
      // Going to the background: the open shoot's photo choices go too (a star changed does not touch the project itself).
      const active = latest.current.state.activeId;
      if (active && syncOn() && signedIn) { queueSync({ projects: [active] }); void flushSync(build).then((r) => { if (r === 'sent') setLast(lastSynced()); }); }
    };
    document.addEventListener('visibilitychange', front);
    return () => document.removeEventListener('visibilitychange', front);
  }, [pull, build, signedIn]);

  // Projects that changed since they were last sent wait in the outbox.
  useEffect(() => {
    if (!on || !signedIn) return;
    const changed = projects.state.projects.filter((p) => (sentAt.current.get(p.id) ?? 0) < p.lastUpdatedAt);
    const gone = [...sentAt.current.keys()].filter((id) => !projects.state.projects.some((p) => p.id === id));
    if (!changed.length && !gone.length) return;
    for (const p of changed) sentAt.current.set(p.id, p.lastUpdatedAt);
    for (const id of gone) sentAt.current.delete(id);
    queueSync({ projects: [...changed.map((p) => p.id), ...gone] });
    send();
  }, [projects.state, on, signedIn, send]);

  // A drive connected or disconnected here.
  useEffect(() => { if (on && signedIn) { queueSync({ setup: true }); send(); } }, [drivesVersion, on, signedIn, send]);
  // Back online: whatever waited goes.
  useEffect(() => { if (on && signedIn && online) send(); }, [online, on, signedIn, send]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  return {
    standing, on, last,
    setOn: (next: boolean) => {
      setSyncOn(next);
      setOnState(next);
      if (next) { sentAt.current.clear(); queueSync({ setup: true, projects: latest.current.state.projects.map((p) => p.id) }); send(); void pull(); }
    },
    stopAndDelete: async () => {
      const result = await stopSyncAndDelete();
      if (result === 'ok') { setOnState(false); setLast(null); sentAt.current.clear(); try { localStorage.removeItem(FETCHED_KEY); } catch { /* nothing kept */ } }
      return result;
    },
  };
}
