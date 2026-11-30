/**
 * A project's photo locations on the desktop app: kept as photos are added, read back when the project is reopened,
 * and Relink for the photos that are not where they were. The rules are the engine's (`engine/locations.ts`); the file
 * system is the desktop adapter's (`providers/v3LinkedFiles.ts`). On the web nothing is linked, so nothing is kept and
 * reopening asks for the photos again, as before.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { V3Engine, V3LinkedFile } from '../contract';
import { photoKey } from '../engine/helpers';
import { matchRelink, relinkedLocation, rememberLocations, reopenPlan, type RelinkQuestion, type V3FileLocation } from '../engine/locations';
import { openLocationStore } from '../engine/persistence';
import { canLinkFiles, filesForRelink, linkedFile, locationOf, statPaths } from '../../providers/v3LinkedFiles';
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

  /** Keep where these photos are, in the project they were added to. Plain Files (web, drops) have no location. */
  const remember = useCallback((projectId: string, files: readonly (File | V3LinkedFile)[]) => {
    const added = files.filter(isLinked).map(locationOf);
    if (!added.length) return;
    chain.current = chain.current.then(async () => store.write(projectId, rememberLocations(await store.read(projectId), added))).catch(() => undefined);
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
  const reopen = useCallback(async (projectId: string): Promise<{ found: number; missing: number } | null> => {
    const list = await store.read(projectId);
    if (!list.length) return null;
    const plan = reopenPlan(list, await statPaths(list.map((file) => file.path)));
    setView(plan.missing.length ? { projectId, missing: plan.missing, questions: [], busy: false } : null);
    addLinked(projectId, plan.found.map(linkedFile));
    return { found: plan.found.length, missing: plan.missing.length };
  }, [store, addLinked]);

  const attach = useCallback((projectId: string, pairs: { missing: V3FileLocation; file: V3FileLocation }[]) => {
    addLinked(projectId, pairs.map(({ missing, file }) => linkedFile(relinkedLocation(missing, file))));
  }, [addLinked]);

  /** Choose a folder; attach the sure matches, ask about the rest. */
  const relink = useCallback(async () => {
    const now = latest.current;
    if (!now || now.busy || !now.missing.length) return;
    setView({ ...now, busy: true });
    try {
      const found = await filesForRelink(new Set(now.missing.map((file) => file.name)), T.relinkChooseFolder);
      if (found === 'cancelled') return;
      const taken = new Set((await store.read(now.projectId)).map((file) => file.path));
      const result = matchRelink(now.missing, found, taken);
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
    setView((v) => (v ? { ...v, questions: v.questions.filter((q) => q !== question) } : v));
  }, [attach, tell]);

  const hide = useCallback(() => setView(null), []);
  const forget = useCallback((projectId: string) => {
    if (latest.current?.projectId === projectId) setView(null);
    void store.remove(projectId);
  }, [store]);

  /** Whether this app can link photos by path at all (the desktop app on a computer). */
  const available = useMemo(canLinkFiles, []);
  return { available, view, remember, reopen, relink, answer, hide, forget };
}
