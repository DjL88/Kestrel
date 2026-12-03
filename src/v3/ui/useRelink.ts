/**
 * A project's photo locations: kept as photos are added, read back when the project is reopened, and Find moved photos
 * for the ones that are not where they were. On the desktop app a location is the photo's path; in a browser that can
 * keep file handles (Chrome, Edge) it is the handle the person chose (`providers/v3WebFiles.ts`), and the browser may
 * ask once to allow reading them again; a Dropbox or OneDrive photo is its link there. The rules are the engine's
 * (`engine/locations.ts`). In a browser that keeps no file handles (Firefox, Safari), photos in a drive this build can
 * read are still kept as their links, so the project reopens them; photos added from the device there have no location
 * and are counted, and a project with none of the first kind asks for its photos again, as before.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { V3Engine, V3LinkedFile } from '../contract';
import { photoKey } from '../engine/helpers';
import { answerRelink, droppedAsMissing, matchRelink, pathsInUse, relinkedLocation, rememberAdded, rememberRelinked, reopenPlan, type RelinkQuestion, type V3FileLocation } from '../engine/locations';
import { openLocationStore } from '../engine/persistence';
import { canLinkFiles, filesForRelink, linkedFile, locationOf, statPaths } from '../../providers/v3LinkedFiles';
import { canRememberDrops, canRememberWebFiles, statWebLinks, webAccess, webFilesForRelink, webLinkedFile } from '../../providers/v3WebFiles';
import { cloudLinkedFileFor, photoSourceBlock, statCloudLinks } from '../../providers/cloudPhotoSources';
import { isCloudLink, PHOTO_SOURCE_KINDS } from '../../core/cloudPhotoSource';
import { isWebLink } from '../../core/webFileLinks';
import { isDesktopApp } from '../../providers/desktopShell';
import { T, say } from './text';

/** A kept location back as a linked file: a photo in Dropbox or OneDrive, one kept by this browser, or one on this computer. */
const fileAt = (location: V3FileLocation) => cloudLinkedFileFor(location) ?? (isWebLink(location.path) ? webLinkedFile(location) : linkedFile(location));

type Where = 'cloud' | 'web' | 'local';
const whereOf = (path: string): Where => (isCloudLink(path) ? 'cloud' : isWebLink(path) ? 'web' : 'local');

/** What is at each kept location now: the service asked for cloud links, the browser for its handles, this computer for the rest. */
async function statAll(paths: readonly string[]) {
  const where = paths.map(whereOf);
  const of = (kind: Where) => paths.filter((_, i) => where[i] === kind);
  const local = of('local');
  const web = of('web');
  const [localStats, cloudStats, webStats] = await Promise.all([
    local.length ? statPaths(local) : Promise.resolve([]),
    statCloudLinks(of('cloud')),
    web.length ? statWebLinks(web) : Promise.resolve([]),
  ]);
  const next = { local: 0, cloud: 0, web: 0 };
  const lists = { local: localStats, cloud: cloudStats, web: webStats };
  return paths.map((_, i) => lists[where[i]][next[where[i]]++] ?? null);
}

const isLinked = (file: File | V3LinkedFile): file is V3LinkedFile => typeof (file as Partial<V3LinkedFile>).path === 'string';

export interface RelinkView {
  /** The project the list belongs to. */
  projectId: string;
  missing: V3FileLocation[];
  questions: RelinkQuestion[];
  busy: boolean;
  /**
   * The browser must be allowed again before it reads this project's photos (after a restart it asks once). Set while
   * that is waiting for the person's press; Allow asks, and then the project opens.
   */
  access?: boolean;
  /** Every listed photo was dropped in and has no folder yet (none has moved): the card says so. */
  dropped?: boolean;
}

/** `unplaced`: of the missing, the photos that were dropped in and have no folder yet (Find moved photos asks for it once). */
export type ReopenResult = { found: number; missing: number; dropped: number; unplaced: number } | null | 'stale' | 'access';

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

  // Closing or reloading the window soon after adding photos must not lose where they are: what is queued is written
  // as the page is hidden, not only after the short wait that gathers several adds into one write.
  useEffect(() => {
    const now = () => { void chain.current.then(() => store.flush()); };
    const hidden = () => { if (document.visibilityState === 'hidden') now(); };
    window.addEventListener('pagehide', now);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', now);
      document.removeEventListener('visibilitychange', hidden);
      now();
    };
  }, [store]);

  /**
   * Keep where these photos are, in the project they were added to. A plain File (dropped in where the browser gives no
   * handle) has no location, so it cannot be reopened: it is counted instead, and reopening says how many need adding again.
   */
  const remember = useCallback((projectId: string, files: readonly (File | V3LinkedFile)[], trackStop = false) => {
    const added = files.filter(isLinked).map(locationOf);
    const dropped = files.filter((file) => !isLinked(file)).map(photoKey);
    if (!added.length && !dropped.length) return;
    const introduced = new Set<string>();
    chain.current = chain.current.then(async () => {
      const prior = await store.read(projectId);
      if (trackStop) {
        const known = new Set([...prior.files.map(photoKey), ...prior.dropped]);
        for (const key of [...added.map(photoKey), ...dropped]) if (!known.has(key)) introduced.add(key);
      }
      store.write(projectId, rememberAdded(prior, added, dropped));
    }).catch(() => undefined);
    // A missing photo added again (Find moved photos, or by hand) is no longer missing.
    const keys = new Set(added.map(photoKey));
    setView((now) => (now && now.projectId === projectId ? { ...now, missing: now.missing.filter((file) => !keys.has(photoKey(file))) } : now));
    if (!trackStop) return undefined;
    return (stopped: ReadonlySet<string>) => {
      // The original selection is saved immediately for crash recovery. Only an explicit Stop withdraws its new,
      // unfinished entries. A pre-existing (possibly offline) catalogue entry stays linked to the project.
      chain.current = chain.current.then(async () => {
        const remove = new Set([...stopped].filter((key) => introduced.has(key)));
        if (!remove.size) return;
        const kept = await store.read(projectId);
        store.write(projectId, { files: kept.files.filter((file) => !remove.has(photoKey(file))), dropped: kept.dropped.filter((key) => !remove.has(key)) });
        await store.flush();
      }).catch(() => undefined);
    };
  }, [store]);

  /** Linked originals of this project into the engine, and their (new) locations kept. */
  const addLinked = useCallback((projectId: string, files: V3LinkedFile[]) => {
    if (!files.length) return;
    engine.addFiles(files);
    remember(projectId, files);
  }, [engine, remember]);

  /**
   * Reopen a project from its recorded locations. Null when it has none (a browser that keeps no handles, or a project
   * from before): the caller asks for the photos as before. 'access' when the browser must be allowed again first and
   * would not ask without a press: the card offers Allow. Otherwise the photos that are there go to the engine and the
   * rest are listed. `ask`: the browser may be asked now (called straight from the person's press); `settle`: a
   * browser that still refuses lists those photos as not found, so Find moved photos can choose their folder again.
   */
  const reopen = useCallback(async (projectId: string, { ask = true, settle = false } = {}): Promise<ReopenResult> => {
    const mine = (generation.current += 1);
    // Once another shoot starts opening, its predecessor's card must not start any more work.
    if (latest.current && latest.current.projectId !== projectId) {
      latest.current = null;
      setView(null);
    }
    reopening.current = projectId;
    // Opened another project, started a new one or removed this one meanwhile: nothing of this one goes anywhere.
    const stale = () => generation.current !== mine;
    const { files: list, dropped } = await store.read(projectId);
    if (stale()) return 'stale';
    // Photos dropped in have no folder yet. Where a folder can be chosen, they are looked for like moved photos: one
    // folder choice, matched by name, size and time, and remembered from then on (not every photo added again).
    const unplaced = canLinkFiles() || canRememberWebFiles() ? droppedAsMissing(dropped) : [];
    if (!list.length) {
      if (!unplaced.length) return null;
      const first: RelinkView = { projectId, missing: unplaced, questions: [], busy: false, dropped: true };
      setView(first);
      latest.current = first;
      return { found: 0, missing: unplaced.length, dropped: 0, unplaced: unplaced.length };
    }
    const webPaths = list.map((file) => file.path).filter(isWebLink);
    // The desktop app reads photos by their path. Photos dropped into it were kept as the web view's own handles, which
    // it may not read after a restart: there the web view is never asked; those photos are looked for by folder instead
    // (below), and then have a path for good.
    const byPath = canLinkFiles();
    if (webPaths.length) {
      const access = await webAccess(webPaths, ask && !byPath).catch(() => ({ granted: 0, needed: 1 }));
      if (stale()) return 'stale';
      if (access.needed && !settle && !byPath) {
        setView({ projectId, missing: [], questions: [], busy: false, access: true });
        return 'access';
      }
    }
    const stats = await statAll(list.map((file) => file.path)).catch((error: unknown) => { if (stale()) return null; throw error; });
    if (stale() || !stats) return 'stale';
    const plan = reopenPlan(list, stats);
    const missing = [...plan.missing, ...unplaced];
    const noFolder = unplaced.length + (byPath ? plan.missing.filter((file) => isWebLink(file.path)).length : 0);
    const next: RelinkView | null = missing.length ? { projectId, missing, questions: [], busy: false, dropped: noFolder === missing.length } : null;
    setView(next);
    latest.current = next;
    addLinked(projectId, plan.found.map(fileAt));
    return { found: plan.found.length, missing: missing.length, dropped: dropped.length - unplaced.length, unplaced: noFolder };
  }, [store, addLinked]);

  /** The session is moving to another project (or a new one): an unfinished reopen or Relink is dropped. */
  const cancel = useCallback(() => {
    generation.current += 1;
    reopening.current = null;
    latest.current = null;
    setView(null);
  }, []);

  const attach = useCallback(async (projectId: string, pairs: { missing: V3FileLocation; file: V3FileLocation }[]) => {
    if (!pairs.length) return;
    const mine = generation.current;
    engine.addFiles(pairs.map(({ missing, file }) => fileAt(relinkedLocation(missing, file))));
    const keys = new Set(pairs.map(({ missing }) => photoKey(missing)));
    setView((now) => (now?.projectId === projectId ? { ...now, missing: now.missing.filter((file) => !keys.has(photoKey(file))) } : now));
    const committed = chain.current.then(async () => {
      const prior = await store.read(projectId);
      if (generation.current !== mine) return false;
      return store.writeConfirmed(projectId, rememberRelinked(prior, pairs));
    }).catch(() => false);
    chain.current = committed;
    const saved = await committed;
    if (generation.current !== mine) return;
    if (saved) tell('done', say('msgRelinked', { count: pairs.length }));
    else tell('error', T.msgRelinkNotSaved);
  }, [engine, store, tell]);

  /** Choose a folder; attach the sure matches, ask about the rest. Answers how many photos it attached. */
  const relink = useCallback(async (): Promise<number> => {
    const now = latest.current;
    if (!now || now.busy || !now.missing.length) return 0;
    const mine = generation.current;
    setView({ ...now, busy: true });
    try {
      const wanted = new Set(now.missing.map((file) => file.name));
      const found = canLinkFiles() ? await filesForRelink(wanted, T.relinkChooseFolder) : canRememberWebFiles() ? await webFilesForRelink(wanted) : 'cancelled';
      if (found === 'cancelled') return 0;
      const { files: list } = await store.read(now.projectId);
      if (generation.current !== mine) return 0;
      // Only the photos that are here hold their paths: a missing photo's own path (a disk plugged back in) is offered.
      const result = matchRelink(now.missing, found, pathsInUse(list, now.missing));
      await attach(now.projectId, result.attach);
      if (generation.current !== mine) return 0;
      if (!result.attach.length && !result.ask.length) tell('info', T.msgRelinkNone);
      setView((v) => (v && v.projectId === now.projectId ? { ...v, questions: result.ask } : v));
      return result.attach.length;
    } catch {
      if (generation.current === mine) tell('error', T.msgAddFailed);
      return 0;
    } finally {
      if (generation.current === mine) setView((v) => (v?.projectId === now.projectId ? { ...v, busy: false } : v));
    }
  }, [store, attach, tell]);

  /**
   * Allow (the browser's own question, from this press), then open the project. If the browser still refuses, the
   * photos are listed as not found, so choosing their folder again with Find moved photos brings them back.
   */
  const allow = useCallback(async (): Promise<ReopenResult> => {
    const now = latest.current;
    if (!now?.access || now.busy) return 'stale';
    const mine = generation.current;
    const stale = () => generation.current !== mine || latest.current?.projectId !== now.projectId;
    setView({ ...now, busy: true });
    const { files: list } = await store.read(now.projectId);
    if (stale()) return 'stale';
    const access = await webAccess(list.map((file) => file.path).filter(isWebLink), true).catch(() => ({ granted: 0, needed: 1 }));
    // Reopen starts a new generation, so a late permission answer must not call it for an old shoot.
    if (stale()) return 'stale';
    if (access.needed) tell('info', T.msgAccessRefused);
    return reopen(now.projectId, { ask: false, settle: true });
  }, [store, reopen, tell]);

  /** The person's answer to one question: a file to use, or null to skip (the photo stays not found). */
  const answer = useCallback((question: RelinkQuestion, file: V3FileLocation | null) => {
    const projectId = latest.current?.projectId;
    if (file && projectId) void attach(projectId, [{ missing: question.missing, file }]);
    // The chosen file is taken away from every other question, so two photos never read one original.
    setView((v) => (v ? { ...v, questions: answerRelink(v.questions, question, file) } : v));
  }, [attach]);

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

  /**
   * Whether this app keeps where photos are at all: the desktop app on a computer (paths), or a browser that keeps file
   * handles from its pickers or from drops.
   */
  const available = useMemo(() => canLinkFiles() || canRememberWebFiles() || (!isDesktopApp() && canRememberDrops())
    // Photos in Dropbox or OneDrive are kept as their links wherever this build can read them, a browser with no file
    // handles included, so a project of them reopens there too.
    || PHOTO_SOURCE_KINDS.some((kind) => photoSourceBlock(kind) === null), []);
  /** Find moved photos needs a folder to look in: the desktop app, or a browser that can choose one. */
  const canFind = useMemo(() => canLinkFiles() || canRememberWebFiles(), []);
  /** The desktop app, where a photo has a path and a folder is chosen with the system's own chooser. */
  const byPath = useMemo(() => canLinkFiles(), []);
  return { available, canFind, byPath, view, remember, reopen, cancel, relink, allow, answer, hide, forget };
}
