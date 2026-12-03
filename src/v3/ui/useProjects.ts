/**
 * The V3 session as a project. The photos open now belong to the active project; its summary (counts, a small cover,
 * when it was last edited) is kept in this browser as the person works, so Projects home can list past shoots. The
 * engine keeps every choice per file (`engine/persistence.ts`), untouched by this hook.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { language } from '../../i18n/messages';
import type { RemovedProjectPhoto, V3Snapshot } from '../contract';
import {
  changeRemovedPhotos, COVER_EDGE, createProject, newProjectId, purgeExpired, purgeProject, readProjects, recordSession, removeProject, renameProject, restoreProject,
  setActive, setCover, setSort, shortDate, writeProjects, type V3ProjectSort, type V3ProjectsState,
} from './projects';
import { say } from './text';
import type { SyncProject } from '../../core/accountSync';
import { joinRemoteProjects } from './accountSyncRules';

/** A small JPEG of a preview the engine already made, for the card. Never the original; fails soft to null. */
async function coverFrom(url: string): Promise<string | null> {
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    const scale = Math.min(1, COVER_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.7);
  } catch {
    return null;
  }
}

export function useProjects(snapshot: V3Snapshot) {
  const [state, setState] = useState<V3ProjectsState>(() => readProjects());
  const latest = useRef(state);
  latest.current = state;

  const update = useCallback((change: (now: V3ProjectsState) => V3ProjectsState) => {
    const next = change(latest.current);
    if (next === latest.current) return next;
    latest.current = next;
    writeProjects(next);
    setState(next);
    return next;
  }, []);

  const photoCount = snapshot.photos.length;
  const picks = snapshot.counts.picks;
  const edited = snapshot.counts.edited;

  // Photos arriving with no shoot open start one, named by today's date.
  useEffect(() => {
    if (photoCount > 0 && !latest.current.activeId) {
      const now = Date.now();
      update((s) => createProject(s, newProjectId(now), say('projectDefaultName', { date: shortDate(now, language) }), now));
    }
  }, [photoCount, update]);

  // Keep the active shoot's counts as the person works.
  const removedLoaded = Boolean(snapshot.removedLoaded);
  useEffect(() => { update((s) => recordSession(s, { photoCount, picks, edited }, Date.now(), removedLoaded)); }, [photoCount, picks, edited, removedLoaded, update]);

  // A cover once there is a preview: the first pick, else the first photo.
  const coverSource = useMemo(() => {
    const withThumb = snapshot.photos.filter((photo) => photo.thumbUrl);
    return (withThumb.find((photo) => photo.picked) ?? withThumb[0])?.thumbUrl ?? null;
  }, [snapshot.photos]);
  const activeHasCover = Boolean(state.projects.find((p) => p.id === state.activeId)?.cover);
  useEffect(() => {
    const id = latest.current.activeId;
    if (!id || activeHasCover || !coverSource) return undefined;
    let live = true;
    void coverFrom(coverSource).then((cover) => { if (live && cover) update((s) => setCover(s, id, cover)); });
    return () => { live = false; };
  }, [coverSource, activeHasCover, update]);

  /** A new project, open now: named `name` when given (Add's New project…), else by today's date. */
  const create = useCallback((name?: string) => {
    const now = Date.now();
    const title = name?.trim() || say('projectDefaultName', { date: shortDate(now, language) });
    return update((s) => createProject(s, newProjectId(now), title, now)).activeId;
  }, [update]);

  const addRestored = useCallback((id: string, name: string, counts: { photoCount: number; picks: number; edited: number }) => {
    const previous = latest.current;
    const next = createProject(previous, id, name, Date.now());
    // Do not make room by silently removing someone else's project or switch the open shoot under them.
    if (next.projects.length !== previous.projects.length + 1) return false;
    const candidate = { ...next, activeId: previous.activeId, projects: next.projects.map((r) => r.id === id ? { ...r, ...counts } : r) };
    if (!writeProjects(candidate)) return false;
    latest.current = candidate;
    setState(candidate);
    return true;
  }, []);

  const changeRemoved = useCallback((id: string, added: RemovedProjectPhoto | null, restored: ReadonlySet<string>) => {
    const next = changeRemovedPhotos(latest.current, id, added, restored);
    // Leave the list and engine exactly as they were if device storage refuses the operation.
    if (!next || !writeProjects(next)) return false;
    latest.current = next;
    setState(next);
    return true;
  }, []);

  return {
    state, changeRemoved,
    create,
    addRestored,
    /** The open shoot's id, starting one now when none is open (photos linked on the desktop are kept in it). */
    ensureActive: useCallback(() => latest.current.activeId ?? create(), [create]),
    activate: useCallback((id: string | null) => update((s) => setActive(s, id)), [update]),
    rename: useCallback((id: string, title: string) => update((s) => renameProject(s, id, title, Date.now())), [update]),
    /** To Recently deleted (restorable for 30 days). */
    remove: useCallback((id: string) => update((s) => removeProject(s, id, Date.now())), [update]),
    restore: useCallback((id: string) => update((s) => restoreProject(s, id)), [update]),
    purge: useCallback((id: string) => update((s) => purgeProject(s, id)), [update]),
    /** Recently deleted shoots past 30 days, gone; returns their ids. */
    purgeExpired: useCallback(() => {
      let gone: string[] = [];
      update((s) => { const result = purgeExpired(s, Date.now()); gone = result.gone; return result.state; });
      return gone;
    }, [update]),
    sort: useCallback((order: V3ProjectSort) => update((s) => setSort(s, order)), [update]),
    /** Projects kept with the account (drives and projects on other devices) joined in; returns those that arrived or changed. */
    join: useCallback((remote: readonly SyncProject[]) => {
      let arrived: SyncProject[] = [];
      update((s) => { const joined = joinRemoteProjects(s, remote); arrived = joined.arrived; return joined.state; });
      return arrived;
    }, [update]),
  };
}
