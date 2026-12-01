/**
 * A project's photo locations on the desktop app: kept as photos are added, read back when the project is reopened,
 * and Relink for the photos that are not where they were. The rules are the engine's (`engine/locations.ts`); the file
 * system is the desktop adapter's (`providers/v3LinkedFiles.ts`). On the web nothing is linked, so nothing is kept and
 * reopening asks for the photos again, as before.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { V3Engine, V3LinkedFile } from '../contract';
import { photoKey } from '../engine/helpers';
import { answerRelink, matchRelink, pathsInUse, relinkedLocation, rememberAdded, reopenPlan, type RelinkQuestion, type V3FileLocation } from '../engine/locations';
import { openLocationStore } from '../engine/persistence';
import { canLinkFiles, filesForRelink, linkedFile, locationOf, statPaths } from '../../providers/v3LinkedFiles';
import { cloudLinkedFileFor, statCloudLinks } from '../../providers/cloudPhotoSources';
import { isCloudLink } from '../../core/cloudPhotoSource';

/** A kept location back as a linked file: a photo in Dropbox or OneDrive, or one on this computer. */
const fileAt = (location: V3FileLocation) => cloudLinkedFileFor(location) ?? linkedFile(location);

/** What is at each kept location now: the service asked for cloud links, this computer for the rest. */
async function statAll(paths: readonly string[]) {
  const cloud = paths.map(isCloudLink);
  const [local, remote] = await Promise.all([
    cloud.every(Boolean) ? Promise.resolve([]) : statPaths(paths.filter((_, i) => !cloud[i])),
    statCloudLinks(paths.filter((_, i) => cloud[i])),
  ]);
  let l = 0;
  let r = 0;
  return paths.map((_, i) => (cloud[i] ? remote[r++] : local[l++]) ?? null);
}
import { T, say } from './text';

const isLinked = (file: File | V3LinkedFile): file is V3LinkedFile => typeof (file as Partial<V3LinkedFile>).path === 'string';

export interface RelinkView {
  /** The project the list belongs to. */
  projectId: string;
  missing: V3FileLocation[];
  questions: RelinkQuestion[];
  busy: boolean;
}

export function useRelink({ engine, tell }: { engine: V3Engine; tell: (kind: 'info' | 'done' | 'error', text: string) => void }) {
  const store = useMemo(() => openLocationStore(), []);
  const [view, setView] = useState<RelinkView | null>(null);
  const latest = useRef(view);
  latest.current = view;

  /** One change to a project's list at a time, so two adds in quick succession never lose one another. */
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  /**
   * Bumped by every reopen and by `cancel` (a new or another project): a reopen or Relink that finishes after the person
   * has moved on does nothing, so one project's photos never land in another's session.
   */
  const generation = useRef(0);
  const reopening = useRef<string | null>(null);

  /**
   * Keep where these photos are, in the project they were added to. A plain File (dropped in) has no path, so it cannot
   * be reopened: it is counted instead, and reopening says how many need adding again.
   */
  const remember = useCallback((projectId: string, files: readonly (File | V3LinkedFile)[]) => {
    const added = files.filter(isLinked).map(locationOf);
    const dropped = files.filter((file) => !isLinked(file)).map(photoKey);
    if (!added.length && !dropped.length) return;
    chain.current = chain.current.then(async () => store.write(projectId, rememberAdded(await store.read(projectId), added, dropped))).catch(() => undefined);
    // A missing photo added again (Relink, or by hand) is no longer missing.
    const keys = new Set(added.map(photoKey));
    setView((now) => (now && now.projectId === projectId ? { ...now, missing: now.missing.filter((file) => !keys.has(photoKey(file))) } : now));
  }, [store]);

  /** Linked originals of this project into the engine, and their (new) locations kept. */
  const addLinked = useCallback((projectId: string, files: V3LinkedFile[]) => {
    if (!files.length) return;
    engine.addFiles(files);
    remember(projectId, files);
  }, [engine, remember]);

  /**
   * Reopen a project from its recorded locations. Null when it has none (the web, or a project from before): the caller
   * asks for the photos as before. Otherwise the photos that are there go to the engine and the rest are listed.
   */
  const reopen = useCallback(async (projectId: string): Promise<{ found: number; missing: number; dropped: number } | null | 'stale'> => {
    const mine = (generation.current += 1);
    reopening.current = projectId;
    // Opened another project, started a new one or removed this one meanwhile: nothing of this one goes anywhere.
    const stale = () => generation.current !== mine;
    const { files: list, dropped } = await store.read(projectId);
    if (stale()) return 'stale';
    if (!list.length) return null;
    const stats = await statAll(list.map((file) => file.path)).catch((error: unknown) => { if (stale()) return null; throw error; });
    if (stale() || !stats) return 'stale';
    const plan = reopenPlan(list, stats);
    setView(plan.missing.length ? { projectId, missing: plan.missing, questions: [], busy: false } : null);
    addLinked(projectId, plan.found.map(fileAt));
    return { found: plan.found.length, missing: plan.missing.length, dropped: dropped.length };
  }, [store, addLinked]);

  /** The session is moving to another project (or a new one): an unfinished reopen or Relink is dropped. */
  const cancel = useCallback(() => {
    generation.current += 1;
    reopening.current = null;
    setView(null);
  }, []);

  const attach = useCallback((projectId: string, pairs: { missing: V3FileLocation; file: V3FileLocation }[]) => {
    addLinked(projectId, pairs.map(({ missing, file }) => linkedFile(relinkedLocation(missing, file))));
  }, [addLinked]);

  /** Choose a folder; attach the sure matches, ask about the rest. */
  const relink = useCallback(async () => {
    const now = latest.current;
    if (!now || now.busy || !now.missing.length) return;
    const mine = generation.current;
    setView({ ...now, busy: true });
    try {
      const found = await filesForRelink(new Set(now.missing.map((file) => file.name)), T.relinkChooseFolder);
      if (found === 'cancelled') return;
      const { files: list } = await store.read(now.projectId);
      if (generation.current !== mine) return;
      // Only the photos that are here hold their paths: a missing photo's own path (a disk plugged back in) is offered.
      const result = matchRelink(now.missing, found, pathsInUse(list, now.missing));
      attach(now.projectId, result.attach);
      if (result.attach.length) tell('done', say('msgRelinked', { count: result.attach.length }));
      else if (!result.ask.length) tell('info', T.msgRelinkNone);
      setView((v) => (v && v.projectId === now.projectId ? { ...v, questions: result.ask } : v));
    } catch {
      tell('error', T.msgAddFailed);
    } finally {
      setView((v) => (v ? { ...v, busy: false } : v));
    }
  }, [store, attach, tell]);

  /** The person's answer to one question: a file to use, or null to skip (the photo stays not found). */
  const answer = useCallback((question: RelinkQuestion, file: V3FileLocation | null) => {
    const projectId = latest.current?.projectId;
    if (file && projectId) { attach(projectId, [{ missing: question.missing, file }]); tell('done', say('msgRelinked', { count: 1 })); }
    // The chosen file is taken away from every other question, so two photos never read one original.
    setView((v) => (v ? { ...v, questions: answerRelink(v.questions, question, file) } : v));
  }, [attach, tell]);

  const hide = useCallback(() => setView(null), []);
  /**
   * The project is off the list: an unfinished reopen of it stops and its Relink list goes. Its photo locations are
   * kept while it is in Recently deleted (`keepLocations`), so Restore reopens it as before, and go with it for good.
   */
  const forget = useCallback((projectId: string, keepLocations = false) => {
    if (reopening.current === projectId) { generation.current += 1; reopening.current = null; }
    if (latest.current?.projectId === projectId) setView(null);
    if (!keepLocations) void store.remove(projectId);
  }, [store]);

  /** Whether this app can link photos by path at all (the desktop app on a computer). */
  const available = useMemo(canLinkFiles, []);
  return { available, view, remember, reopen, cancel, relink, answer, hide, forget };
}
