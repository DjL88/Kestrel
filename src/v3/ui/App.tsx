/**
 * InFlight V3 "Places": Add → Choose → Edit → Share, plus Jobs, over one `V3Engine`.
 *
 * The shell owns the way round (rail on a computer, one tab bar on a phone), the top bar with the place's primary
 * button, Undo and Redo, the Jobs bar and its list (running, then Done), messages that wait, the key sheet, Settings, every key and
 * device input (input/useShellInput.ts), docking panels (dock/), drop-anywhere and the file pickers. Each place is its
 * own component and talks to the shell through `shellContext.tsx`. Every word comes from the `v3` i18n area.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { resolveTheme } from '../../v2/ui/themePreference';
import type { V3Engine, V3LinkedFile, V3Snapshot } from '../contract';
import type { AccountMenuActions } from './AccountMenu';
import { AccountSection, AccountSheet } from './AccountSheet';
import { accountHintWanted, dismissAccountHint, greetingName, proScreensOn } from './account';
import { HomeInsights } from './HomeInsights';
import { saveGroupBy } from './chooseGroups';
import { AddScreen } from './AddScreen';
import { ChooseScreen } from './ChooseScreen';
import { shellLayoutFor, type ShellLayout } from './dock/dockRules';
import { EditScreen } from './EditScreen';
import { RemovedPhotos } from './RemovedPhotos';
import { ExportScreen } from './ExportScreen';
import { FilePickers, type FilePickersHandle } from './FilePickers';
import { commandById, isMacPlatform, type V3CommandId } from './input/commands';
import { setV3MenuState, v3MenuEnabled } from '../../providers/v3MenuBridge';
import { lastPointerKind, subscribePointerKind, trackPointerKind } from './input/pen';
import { resetSliderInUse, stepSliderInUse, trackSliderInUse } from './input/sliderDial';
import { useShellInput } from './input/useShellInput';
import { JobsBar, JobsList } from './JobsBar';
import { CloudOfferCard } from './CloudOffer';
import { jobsFromSnapshot, jobsMarker, listingJob, receiptSignature, percentOf, type V3Listing } from './jobs';
import { CommandSearch } from './CommandSearch';
import { LiveShootCard, useLiveShoot } from './LiveShoot';
import { CopyToSection, useCopyOriginals } from './CopyTo';
import { canCopyOriginals } from '../../providers/copyOriginals';
import { withLiveShoot } from './liveShootJob';
import { latestFrame } from '../../core/liveShoot';
import { MessageStack, useMessageQueue } from './Messages';
import { Rail, SavedLine, TabBar, ThumbRow, TopBar, UndoRedo, placeName, type PlaceNavProps } from './Places';
import { setPlaceBack } from '../../providers/overlayBack';
import { backPlace, disabledReason, placeForCommand, settlePlace, type Place } from './placeKeys';
import { ProjectsHome } from './ProjectsHome';
import { movePlace } from './placeMotion';
import { carryOnName, editedWhen, openAction, shortDate } from './projects';
import { language } from '../../i18n/messages';
import { ProSheet } from './ProSheet';
import { PlanSection } from './PlanSection';
import { usePlanState } from './plans';
import { usePlanSync } from './usePlan';
import { RelinkCard } from './RelinkCard';
import { AutoCorrectSection } from './AutoCorrectSection';
import { SettingsSheet } from './SettingsSheet';
import { SECTION_TAB, type SettingsTab } from './settingsTabs';
import { UsageSection } from './UsageSection';
import { keyboardSeen, subscribeKeyboardSeen, trackKeyboard } from './input/keyboardSeen';
import { EditLearningSection, useEditLearningSharing } from './EditLearningSection';
import { startEditLearning } from './editLearning';
import { useEditHistory } from './editHistory';
import { useV3Settings } from './settings';
import { CommandRegistry, DockRegistry, ShellContext, type ShellApi } from './shellContext';
import { Sheet } from './Sheet';
import { dragHasFiles, dropReader } from './drop';
import { handlesFromDrop } from '../../providers/v3WebFiles';
import { coarseProgress } from './format';
import { isEditing, isSettled } from './filters';
import { T, num, photoCount as photoCountWords, say } from './text';
import { useAccount, useOnline } from './useAccount';
import { useSnapshot } from './useEngine';
import { BACKUP_EXT, BACKUP_LIMIT, deleteBackupSeed, parseBackup, restoredProjectId, saveBackupSeed } from '../engine/projectBackup';
import { saveOneFile } from '../../providers/v3Save';
import { safeExportName } from '../../core/exportPlace';
import { useProjects } from './useProjects';
import { useRelink, type ReopenResult } from './useRelink';
import { namesInPhotos } from '../../core/nameLibrary';
import { checkSharedNames, rememberSeenNames } from '../../providers/sharedNameList';
import { useSidecars } from './useSidecars';
import { splitSidecars } from './sidecars';
import { useReducedMotion, useTheme } from './useMedia';
import './shell.css';
import { useAccountSync } from './useAccountSync';
import { ConnectToOpen, SyncSection } from './SyncSection';
import { drivesToConnect } from './accountSyncRules';
import { DRIVES } from './addSources';
import { useDriveStates } from './DrivesSection';
import './skins.css';
import { useClientPicks } from './useClientPicks';
import './design.css';
import { focusModeKey, focusModeShown } from '../../core/focusMode';

type SheetName = 'search' | 'settings' | 'jobs' | 'account' | 'pro' | null;

/** The shell layout for this window, following resizes and the pointer (touch tablets get big targets). */
function useLayout(): ShellLayout {
  const read = () => (typeof window === 'undefined' ? 'desktop' : shellLayoutFor({
    width: window.innerWidth, height: window.innerHeight,
    coarse: typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
  }));
  return useSyncExternalStore((listener) => {
    window.addEventListener('resize', listener);
    return () => window.removeEventListener('resize', listener);
  }, read, () => 'desktop' as ShellLayout);
}

export default function App({ engine }: { engine: V3Engine }) {
  const snapshot = useSnapshot(engine);
  const settings = useV3Settings();
  // The remembered "Auto edit all" reaches the engine at start (and on each change), so a pick first opened after a
  // reload is prepared the way the person chose; a pick that already has its own route keeps it.
  useEffect(() => { engine.setEditRoute(settings.autoEditAll); }, [engine, settings.autoEditAll]);
  const systemTheme = useTheme();
  const reducedMotion = useReducedMotion();
  const layout = useLayout();
  const isMac = useMemo(isMacPlatform, []);
  const pointer = useSyncExternalStore(subscribePointerKind, lastPointerKind, () => null);
  const [place, setPlace] = useState<Place>('add');
  /**
   * The photo you are on, kept as you move between Choose, Edit and Share (owner, 30 Nov: "switching windows should
   * maintain the current photo"). Each place opens on it while it shows it, and tells the shell when you move on.
   */
  const [currentPhoto, setCurrentPhoto] = useState<string | null>(null);
  const [sheet, setSheetState] = useState<SheetName>(null);
  // Focus mode (X12): the photo alone. Never saved; an open sheet shows the full layout again.
  const [focusOn, setFocusOn] = useState(false);
  // Settings opened at About (the desktop menu's Help › Build information…): which part is unfolded; cleared on any other open.
  const [aboutPart, setAboutPart] = useState<'credits' | 'licences' | null>(null);
  const setSheet = useCallback((next: SheetName) => { setAboutPart(null); setSheetState(next); }, []);
  // Settings' open tab (null: Account on a computer, the list of tabs on a phone).
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const keyboard = useSyncExternalStore(subscribeKeyboardSeen, keyboardSeen, () => false);
  useEffect(() => trackKeyboard(), []);
  const [receiptsOpen, setReceiptsOpen] = useState(false);
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const [dragging, setDragging] = useState(false);
  const [gamepadName, setGamepadName] = useState<string | null>(null);
  const [primarySlot, setPrimarySlot] = useState<HTMLDivElement | null>(null);
  const [titleSlot, setTitleSlot] = useState<HTMLDivElement | null>(null);
  const [toolSlot, setToolSlot] = useState<HTMLDivElement | null>(null);
  const pickers = useRef<FilePickersHandle>(null);
  const main = useRef<HTMLElement>(null);
  const messages = useMessageQueue();
  const commands = useMemo(() => new CommandRegistry(), []);
  const docks = useMemo(() => new DockRegistry(), []);
  const [registeredVersion, setRegisteredVersion] = useState(0);
  useEffect(() => commands.subscribe(() => setRegisteredVersion((v) => v + 1)), [commands]);

  const tell = messages.say;
  // Projects home and the optional account (from V2). Nothing in Add, Choose, Edit, Share or Jobs waits for either.
  const projects = useProjects(snapshot);
  const [removedProjectId, setRemovedProjectId] = useState<string | null>(null);
  const activeRemoved = projects.state.projects.find((project) => project.id === projects.state.activeId)?.removedPhotos;
  const removedProject = projects.state.projects.find((project) => project.id === removedProjectId);
  useLayoutEffect(() => { engine.setBackupProject?.(projects.state.activeId); }, [engine, projects.state.activeId]);
  useLayoutEffect(() => { engine.setRemovedPhotoKeys?.(activeRemoved?.map((entry) => entry.key) ?? []); }, [engine, activeRemoved]);

  const removePhoto = (photoId: string) => {
    const id = projects.state.activeId;
    const entry = engine.projectPhotoRemoval?.(photoId);
    if (!id || !entry || !projects.changeRemoved(id, entry, new Set())) { tell('error', T.removedPhotosSaveFailed); return; }
    engine.setRemovedPhotoKeys?.([entry.key, ...(activeRemoved ?? []).map((row) => row.key)]);
    tell('info', T.removedPhotosMoved);
    if (!engine.snapshot().photos.some((photo) => photo.picked)) setPlace('add');
  };
  const restoreRemoved = (keys: readonly string[]) => {
    if (!removedProject) return false;
    const restored = new Set(keys);
    if (!projects.changeRemoved(removedProject.id, null, restored)) { tell('error', T.removedPhotosSaveFailed); return false; }
    const remaining = (removedProject.removedPhotos ?? []).filter(({ key }) => !restored.has(key));
    if (projects.state.activeId === removedProject.id) engine.setRemovedPhotoKeys?.(remaining.map(({ key }) => key));
    if (!remaining.length) setRemovedProjectId(null);
    return true;
  };
  const backupBusy = useRef(false);
  const restoreInput = useRef<HTMLInputElement>(null);
  const restoreBackup = async (file: File) => {
    if (backupBusy.current) return;
    backupBusy.current = true;
    let id: string | undefined;
    try {
      if (file.size > BACKUP_LIMIT) throw new Error('Backup too large');
      const backup = parseBackup(await file.text());
      id = `restore-${crypto.randomUUID()}`;
      await saveBackupSeed(id, backup);
      const edits = backup.photos.flatMap((photo) => [photo.edit, ...photo.copies.map((c) => c.edit)]);
      if (!projects.addRestored(id, say('projectRestoredName', { name: backup.title }), {
        photoCount: edits.length, picks: edits.filter((e) => e.picked).length, edited: edits.filter((e) => e.recipe).length,
      })) throw new Error('Could not save restored project');
      tell('done', T.projectBackupRestored);
    } catch {
      if (id) await deleteBackupSeed(id).catch(() => undefined);
      tell('error', T.projectBackupRestoreFailed);
    } finally { backupBusy.current = false; }
  };
  // Where each project's photos are (desktop paths, or a browser's kept file handles), reopening from there, and Find
  // moved photos. Not used where neither is offered (Firefox, Safari, phones).
  const relink = useRelink({ engine, tell });
  const backUpProject = async (id: string) => {
    if (backupBusy.current || projects.state.activeId !== id || !engine.backupProject) return;
    const name = projects.state.projects.find((p) => p.id === id)?.title;
    if (!name || relink.view?.missing.length) return;
    backupBusy.current = true;
    try {
      tell('info', T.projectBackupWorking);
      const blob = await engine.backupProject(name);
      if ((await saveOneFile(blob, safeExportName(name + BACKUP_EXT))).saved) tell('done', T.projectBackupSaved);
    } catch {
      tell('error', T.projectBackupFailed);
    } finally { backupBusy.current = false; }
  };
  const { available: canLink, remember } = relink;
  const { ensureActive } = projects;
  // XMP sidecars added with the photos bring in their stars and picks; Save XMP writes them for other apps (from V2).
  const { take: takeSidecars, save: saveSidecars } = useSidecars({ engine, snapshot, tell });
  // Recently deleted shoots past 30 days go for good once a session starts, with their kept photo locations.
  useEffect(() => { for (const id of projects.purgeExpired()) relink.forget(id); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const account = useAccount();
  // Edit learning: the on-device record of Auto vs final (editLearning.ts), and opt-in sharing only while it is on.
  useEffect(() => startEditLearning(engine), [engine]);
  useEditLearningSharing(useEditHistory().switches.shareEdits && account.profile !== null);
  const online = useOnline();
  // The client's picks for the open shoot (Export › Send to a client): asked only in Choose, online, and only for a shoot
  // that sent a link from this device.
  const clientPicks = useClientPicks({ projectId: projects.state.activeId, photos: snapshot.photos, online, active: place === 'choose' });
  // Settings › Auto Correct: the shared name list is downloaded at most once a day when online (never anything sent),
  // and the camera and lens names in these photos are remembered on this device, so the tab lists only your own.
  useEffect(() => { if (online) void checkSharedNames(); }, [online]);
  const namesKey = `${snapshot.photos.length}:${snapshot.counts.measured}`;
  useEffect(() => {
    const timer = window.setTimeout(() => rememberSeenNames(namesInPhotos(engine.snapshot().photos)), 1_500);
    return () => window.clearTimeout(timer);
  }, [engine, namesKey]);
  // Drives and projects on other devices (Pro): only while signed in and switched on in Settings › Account.
  // The portable restore is on this device only; do not advertise a project whose seed is never uploaded.
  const syncProjects = useMemo(() => ({
    ...projects.state,
    activeId: restoredProjectId(projects.state.activeId) ? null : projects.state.activeId,
    projects: projects.state.projects.filter((p) => !restoredProjectId(p.id)),
    deleted: projects.state.deleted?.filter((p) => !restoredProjectId(p.id)),
  }), [projects.state]);
  const sync = useAccountSync({ signedIn: account.profile !== null, online, projects: { ...projects, state: syncProjects } });
  const driveStates = useDriveStates();
  // Pro is kept from V2 but off: only a verified admin flag could turn it on, and V3 loads none (Pro TBC).
  const proOn = useMemo(() => proScreensOn(), []);
  // Basic and Pro, credits and the Basic watermark (owner, 1 Dec 2026): behind the plans switch, off by default (plans.ts).
  const planSync = usePlanSync(account.known ? account.profile !== null : null, online);
  const plan = usePlanState();
  const proSheetOn = proOn || plan.on;
  const [hintOn, setHintOn] = useState(true);
  const nameOf = greetingName(account.profile);
  const greeting = account.profile ? (nameOf ? say('welcomeBackNamed', { name: nameOf }) : T.welcomeBack) : null;
  const photoCount = snapshot.photos.length;
  const pickCount = snapshot.counts.picks;
  const content = useMemo(() => ({ photos: photoCount, picks: pickCount }), [photoCount, pickCount]);
  // Shoot tethered: frames go through the same add as the pickers (addFiles, below), so each lands in Choose and the project.
  const liveAdd = useRef<(files: readonly (File | V3LinkedFile)[]) => void>(() => undefined);
  const liveProject = useRef<() => string>(() => '');
  const projectTitle = useRef<(id: string | null | undefined) => string>(() => '');
  const live = useLiveShoot(useCallback((files: readonly (File | V3LinkedFile)[]) => liveAdd.current(files), []), useCallback(() => liveProject.current(), []));
  // Copy to (preview, off by default): photos from a card are copied, checked and read from the copy (CopyTo.tsx).
  const copies = useCopyOriginals();
  const engineJobs = useMemo(() => jobsFromSnapshot(snapshot), [snapshot]);
  // Photos chosen in the desktop dialog that are still being listed: a job at once, before the import can start.
  const [listing, setListing] = useState<V3Listing | null>(null);
  const listingNow = useRef(false);
  const onListing = useCallback((next: V3Listing | null) => { listingNow.current = next !== null; setListing(next); }, []);
  const jobs = useMemo(() => withLiveShoot(withLiveShoot(withLiveShoot(engineJobs, listingJob(listing), []), live.job, live.ended), copies.job, copies.receipts),
    [engineJobs, listing, live.job, live.ended, copies.job, copies.receipts]);
  const liveLatest = useMemo(() => latestFrame(snapshot.photos, live.names), [snapshot.photos, live.names]);
  const marker = jobsMarker(jobs, seen);
  const theme = resolveTheme(settings.theme, systemTheme === 'dark');
  // The Carry on card names the open shoot: its project, else the first photo's folder or file name.
  const openRecord = projects.state.projects.find((p) => p.id === projects.state.activeId) ?? null;
  const firstPhoto = snapshot.photos[0] ?? null;
  const carryOn = useMemo(() => (photoCount > 0 ? {
    name: carryOnName(openRecord, firstPhoto ? { name: firstPhoto.name } : null),
    count: photoCount,
    edited: snapshot.counts.edited,
    when: openRecord ? editedWhen(openRecord.lastUpdatedAt, Date.now(), language) : null,
  } : null), [photoCount, openRecord, firstPhoto, snapshot.counts.edited]);

  // A place with nothing left to show (Start again, Forget) settles on the nearest open place.
  useEffect(() => { setPlace((now) => settlePlace(now, content)); }, [content]);
  // Each place starts at its top.
  useEffect(() => { main.current?.scrollTo?.({ top: 0 }); }, [place]);
  useEffect(() => trackSliderInUse(), []);
  useEffect(() => trackPointerKind(), []);

  // The place now and whether movement is wanted, for the slide between places (placeMotion.ts, design.css).
  const placeNow = useRef(place);
  placeNow.current = place;
  const calmNow = useRef(false);
  calmNow.current = settings.calmMotion || reducedMotion;
  // Read the engine now, not the last render: "Edit my best" picks and opens Edit in one press.
  const go = useCallback((next: Place) => {
    const now = engine.snapshot();
    const reason = disabledReason(next, { photos: now.photos.length, picks: now.counts.picks });
    if (reason) { tell('info', T[reason]); return; }
    movePlace(placeNow.current, next, () => setPlace(next), calmNow.current);
  }, [engine, tell]);

  const openReceipts = useCallback((open: boolean) => {
    if (open) { setSeen(new Set(jobs.receipts.map(receiptSignature))); engine.markJobsSeen(); }
    if (layout === 'phone') setSheet(open ? 'jobs' : null); else setReceiptsOpen(open);
  }, [engine, jobs, layout]);

  const addFiles = useCallback((chosen: readonly (File | V3LinkedFile)[]) => {
    // XMP sidecars are read for their photos' stars and picks, never added as photos (or counted as unreadable).
    const { photos: files, sidecars: xmp } = splitSidecars(chosen);
    takeSidecars(xmp.filter((file): file is File => file instanceof File), files.map((file) => file.name));
    if (files.length === 0) return;
    if (copies.wants(files)) {
      // Copy to (preview): photos from a card are copied and checked first, then added from the copy.
      const projectId = canLink ? ensureActive() : null;
      copies.addWithCopies(files, projectTitle.current(projectId), (some) => {
        if (!some.length) return;
        const onStopped = projectId ? remember(projectId, some, true) : undefined;
        engine.addFiles(some, { onStopped });
      });
    } else {
      const projectId = canLink ? ensureActive() : null;
      const onStopped = projectId ? remember(projectId, files, true) : undefined;
      engine.addFiles(files, { onStopped });
    }
    setPlace((current) => {
      if (current !== 'add') return current;
      tell('info', T.msgOpenedChoose); // the only automatic change of place, and it says so
      return 'choose';
    });
  }, [engine, tell, canLink, ensureActive, remember, takeSidecars, copies.wants, copies.addWithCopies]);
  liveAdd.current = addFiles;
  // Read when used (not when drawn), so addFiles keeps one identity while projects change.
  projectTitle.current = (id) => projects.state.projects.find((p) => p.id === id)?.title ?? '';
  liveProject.current = () => projectTitle.current(projects.state.activeId);
  const addFailed = useCallback(() => tell('error', T.msgAddFailed), [tell]);
  const addUnreadable = useCallback((names: readonly string[]) => {
    const shown = names.slice(0, 5).join(', ');
    const extra = names.length - 5;
    tell('error', say('msgAddUnreadable', { names: extra > 0 ? `${shown} (+${num(extra)})` : shown }));
  }, [tell]);

  useDropAnywhere(addFiles, setDragging, canLink);

  // What a reopen found, said in words; with every photo there, the project goes to Choose.
  const afterReopen = useCallback((name: string, opened: Exclude<ReopenResult, null | 'stale'>) => {
    // The browser must be allowed again first: the card on Add says so and offers Allow.
    if (opened === 'access') { tell('info', say('msgReopenAllow', { name })); return; }
    // Photos dropped in had no location to remember: said, so none goes missing without a word.
    if (opened.dropped) tell('info', say(relink.canFind ? 'msgReopenDropped' : 'msgReopenNotKept', { count: opened.dropped }));
    if (opened.missing) tell('info', say('msgReopenMissing', { name, count: opened.missing }));
    else {
      // Only from Add: someone who has gone back to Projects meanwhile stays there.
      setPlace((current) => {
        if (current !== 'add') return current;
        tell('info', T.msgOpenedChoose);
        return 'choose';
      });
    }
  }, [tell, relink.canFind]);

  // The open shoot goes to Choose; any other reopens its photos from where they were (where this app keeps that) or
  // asks for them again, and its choices come back.
  const openProject = useCallback((id: string) => {
    // Photos chosen a moment ago are still being listed: they arrive by themselves, so nothing is asked for again (and
    // the project is not cleared under them).
    if (listingNow.current) { tell('info', T.msgStillListing); setPlace('add'); return; }
    const now = engine.snapshot();
    if (openAction(projects.state, id, now.photos.length) === 'choose') { go('choose'); return; }
    if (now.removedLoaded && projects.state.activeId === id && !now.photos.length) {
      setRemovedProjectId(id);
      return;
    }
    if (now.photos.length > 0 || now.removedLoaded || now.importing) engine.clear();
    const record = projects.state.projects.find((p) => p.id === id);
    engine.setRemovedPhotoKeys?.(record?.removedPhotos?.map((row) => row.key) ?? []);
    engine.setBackupProject?.(id);
    projects.activate(id);
    const name = record?.title ?? '';
    setPlace('add');
    const readd = () => { tell('info', restoredProjectId(id) ? T.projectBackupOriginals : say('msgReaddShoot', { name })); pickers.current?.openFiles(); };
    if (!relink.available) { readd(); return; }
    // The photos are read again from where they were (this press may let the browser ask to allow that once); any not
    // there are listed on Add with Find moved photos.
    void relink.reopen(id).then((opened) => {
      if (opened === 'stale') return; // the person opened another project or started a new one meanwhile
      if (!opened) { readd(); return; }
      // Every photo was dropped in, so none has a folder yet: on the desktop app the folder is asked for once, now
      // (this press opens the chooser), its photos are matched by name, size and time, and it is remembered.
      if (opened !== 'access' && relink.byPath && opened.found === 0 && opened.unplaced > 0 && opened.unplaced === opened.missing) {
        tell('info', say('msgReopenChoose', { name }));
        void relink.relink().then((attached) => {
          if (attached < opened.missing) return; // the rest stay listed on Add, with Find moved photos
          setPlace((current) => {
            if (current !== 'add') return current;
            tell('info', T.msgOpenedChoose);
            return 'choose';
          });
        });
        return;
      }
      afterReopen(name, opened);
    }, readd);
  }, [engine, projects, go, tell, relink, afterReopen]);

  // Allow on Add's card: the browser asks (from this press), then the project opens.
  const allowAccess = useCallback(() => {
    const id = relink.view?.projectId;
    const name = projects.state.projects.find((p) => p.id === id)?.title ?? '';
    void relink.allow().then((opened) => { if (opened && opened !== 'stale') afterReopen(name, opened); }, () => tell('error', T.msgAddFailed));
  }, [relink, projects, afterReopen, tell]);

  const newProject = useCallback((name?: string) => {
    const now = engine.snapshot();
    const open = projects.state.projects.find((p) => p.id === projects.state.activeId);
    relink.cancel(); // an unfinished reopen of another project must not land in this new one
    if (now.photos.length > 0 || now.removedLoaded || now.importing) {
      engine.clear();
      if (open) tell('info', say('msgProjectSaved', { name: open.title }));
    } else if (open && open.photoCount === 0 && !open.removedPhotos?.length && name) {
      // Named before any photos and then named again (the file picker was closed): the empty shoot takes the new name,
      // never a second empty one.
      projects.rename(open.id, name);
      setPlace('add');
      return;
    }
    engine.setBackupProject?.(null);
    engine.setRemovedPhotoKeys?.([]);
    projects.create(name);
    setPlace('add');
  }, [engine, projects, tell, relink]);
  // The open project's name, renamable where it is shown (header, Add's Carry on card).
  const openProjectName = content.photos > 0 && openRecord ? { name: openRecord.title, onRename: (title: string) => projects.rename(openRecord.id, title) } : null;

  const carryOnAfterSignIn = useCallback(() => {
    if (engine.snapshot().photos.length > 0) go('choose'); else setPlace('add');
  }, [engine, go]);

  const signOut = useCallback(() => {
    void account.signOut().then((ok) => tell(ok ? 'done' : 'error', ok ? T.accountSignedOutDone : T.accountSignOutFailed));
  }, [account, tell]);

  // The account menu at the rail's foot (and the phone's ⋯): Settings, Keyboard shortcuts, Language, About, Sign in.
  // Settings opens on a tab: the menu's Language opens Appearance, About opens Account, Keyboard shortcuts opens Shortcuts.
  const openSettings = useCallback((tab: SettingsTab | null = null) => { setSheet('settings'); setSettingsTab(tab); }, [setSheet]);
  const openSettingsAt = useCallback((id: string) => {
    openSettings(SECTION_TAB[id] ?? null);
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }), 50);
  }, [openSettings]);
  const menu: AccountMenuActions = {
    signedInName: account.profile ? (nameOf ?? '') : null,
    isMac,
    keyboard: layout === 'desktop' || layout === 'wide' || keyboard,
    onSettings: () => openSettings(),
    onKeys: () => openSettings('shortcuts'),
    onLanguage: () => openSettingsAt('v3-set-language'),
    onAbout: () => openSettingsAt('v3-set-about'),
    onSignIn: () => setSheet('account'),
    onSignOut: signOut,
  };

  // Jobs already has the import receipt. Keep it there so a routine success can't sit over Edit controls.
  // Unreadable files still get an immediate warning as well as named details in Jobs.
  const wasReading = useRef(false);
  useEffect(() => {
    const reading = snapshot.importing || snapshot.counts.arriving > 0;
    if (wasReading.current && !reading && snapshot.counts.unreadable > 0) {
      tell('error', say('msgCouldNotOpenDone', { count: snapshot.counts.unreadable }));
    }
    wasReading.current = reading;
  }, [snapshot, tell]);

  const warnedBackupFiles = useRef(new Set<string>());
  useEffect(() => {
    const missed = snapshot.photos.filter((p) => p.backupMatched === false && !warnedBackupFiles.current.has(p.id));
    if (!missed.length) return;
    for (const p of missed) warnedBackupFiles.current.add(p.id);
    tell('error', T.projectBackupUnmatched);
  }, [snapshot.photos, tell]);

  const runShell = useCallback((id: V3CommandId) => {
    const target = placeForCommand(id);
    if (target) { go(target); return; }
    switch (id) {
      case 'jobs.toggle': openReceipts(layout === 'phone' ? sheet !== 'jobs' : !receiptsOpen); break;
      case 'help.keys': openSettings('shortcuts'); break;
      case 'app.search': setSheet('search'); break;
      case 'app.settings': openSettings(); break;
      case 'app.about': openSettings('account'); setAboutPart('licences'); break;
      case 'file.open': pickers.current?.openFiles(); break;
      case 'file.openFolder': pickers.current?.openFolder(); break;
      // The desktop menu's Settings › Your own AI… and Macro pad and shortcuts…: Settings, at that part.
      case 'app.ownAi': openSettingsAt('v3-set-own-ai'); break;
      case 'app.controls': openSettingsAt('v3-set-controls'); break;
      case 'app.storage': openSettingsAt('v3-set-drives'); break;
      case 'panel.dockCycle': docks.cycle(); break;
      case 'view.focusMode': setFocusOn((on) => !on); break;
      case 'slider.up': case 'slider.down': case 'slider.upMore': case 'slider.downMore': {
        const steps = { 'slider.up': 1, 'slider.down': -1, 'slider.upMore': 10, 'slider.downMore': -10 }[id];
        if (!stepSliderInUse(steps)) tell('info', T.msgNothingToStep);
        break;
      }
      case 'slider.reset': if (!resetSliderInUse()) tell('info', T.msgNothingToStep); break;
      default: break;
    }
  }, [go, openReceipts, layout, sheet, receiptsOpen, docks, tell, openSettings, openSettingsAt]);

  const run = useShellInput({ isMac, controls: settings.controls, commands, runShell, onGamepad: setGamepadName });

  // The desktop menu bar greys out what the place on screen cannot do (src/providers/v3MenuBridge.ts); a browser has none.
  useEffect(() => {
    const now = commands.registered();
    setV3MenuState(v3MenuEnabled((id) => now.has(id) || commandById(id).owner === 'shell'));
  }, [commands, registeredVersion, place]);

  // The place on screen now, not when this was made: Android's Back reaches this through setPlaceBack, which is told of
  // a new `back` only once the page has drawn the new place, so a Back pressed in between must not act for the old one.
  const back = useCallback(() => {
    const handler = commands.handler('nav.back');
    if (handler) { handler('press'); return; }
    const to = backPlace(placeNow.current);
    if (to) go(to);
  }, [commands, go]);
  // The phone and tablet apps' system Back (Android) does what the top bar's Back does, once no sheet is open; on Add,
  // with nowhere to go back to, it leaves the app (providers/overlayBack.ts). Nothing happens in a browser or on a computer.
  const canGoBack = backPlace(place) !== null || commands.registered().has('nav.back');
  useEffect(() => { setPlaceBack(canGoBack ? back : null); }, [canGoBack, back, registeredVersion]);
  useEffect(() => () => setPlaceBack(null), []);

  const registered = useMemo(() => commands.registered(), [commands, registeredVersion]);
  const showUndo = place === 'edit' || registered.has('edit.undo');
  const undo = showUndo ? <UndoRedo onUndo={() => run('edit.undo')} onRedo={() => run('edit.redo')} /> : null;

  const status = useMemo(() => {
    const { total, measured, arriving } = snapshot.counts;
    if (arriving > 0 || snapshot.importing) return say('measuring', { done: coarseProgress(measured, total), total });
    const pickPhotos = snapshot.photos.filter((photo) => photo.picked);
    if (pickPhotos.some((photo) => isEditing(photo.edit.status))) {
      const settled = pickPhotos.filter((photo) => isSettled(photo.edit.status)).length;
      return say('summaryWorking', { done: coarseProgress(settled, pickPhotos.length), total: pickPhotos.length });
    }
    return total > 0 ? say('allMeasured', { total }) : '';
  }, [snapshot]);

  const ready = snapshot.photos.filter((photo) => photo.picked && isSettled(photo.edit.status)).length;
  const navProps: PlaceNavProps = {
    place, content, onPlace: go, onBlocked: (reason) => tell('info', reason),
    badges: {
      choose: content.photos > 0 ? { text: num(content.photos), description: say('badgePhotos', { count: content.photos }) } : undefined,
      share: ready > 0 ? { text: num(ready), description: say('badgeReady', { count: ready }) } : undefined,
    },
    jobsOpen: layout === 'phone' ? sheet === 'jobs' : receiptsOpen,
    onJobs: () => runShell('jobs.toggle'),
    running: jobs.running.length,
    marker,
    // Phone Edit: the Jobs line steps aside for the photo, so the tab bar's Jobs says how far the first job is.
    percent: layout === 'phone' && place === 'edit' && jobs.running[0] && jobs.running[0].state === 'running'
      ? percentOf(jobs.running[0].done, jobs.running[0].total) : null,
  };

  const shell: ShellApi = useMemo(() => ({
    layout, commands, docks, say: tell, primarySlot, titleSlot, toolSlot,
  }), [layout, commands, docks, tell, primarySlot, titleSlot, toolSlot]);

  const phone = layout === 'phone';
  const phoneEditTop = phone && place === 'edit';
  const retryPhotoSave = engine.retryPhotoSave ? () => { void engine.retryPhotoSave?.(); } : undefined;
  const desktopPhotoSave = (layout === 'desktop' || layout === 'wide') && snapshot.saveState
    ? <SavedLine state={snapshot.saveState} onRetry={retryPhotoSave} /> : null;
  const focused = focusModeShown(focusOn, sheet !== null);
  // Esc leaves focus mode before anything else sees it (so it never also closes or goes back a level).
  useEffect(() => {
    if (!focused) return undefined;
    const leave = (event: KeyboardEvent) => {
      if (focusModeKey(true, event) !== 'exit') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setFocusOn(false);
    };
    window.addEventListener('keydown', leave, true);
    return () => window.removeEventListener('keydown', leave, true);
  }, [focused]);

  const style = { '--v3-text-scale': String(settings.textScale) } as CSSProperties;
  return (
    <ShellContext.Provider value={shell}>
      <div
        className="inflight-v2 inflight-v3 v3-root v3-shell"
        data-v2-theme={theme}
        data-skin={settings.look === 'classic' ? undefined : settings.look}
        data-layout={layout}
        data-place={place}
        data-screen={place}
        data-hand={settings.leftHanded ? 'left' : 'right'}
        data-calm-motion={settings.calmMotion || reducedMotion ? 'true' : undefined}
        data-calm-readouts={settings.calmReadouts ? 'true' : undefined}
        data-input={pointer ?? undefined}
        data-key-hints={settings.keyHints ? 'on' : undefined}
        data-focus-mode={focused ? 'on' : undefined}
        style={style}
      >
        <a className="v3-skip" href="#v3-main">{T.skipToMain}</a>
        {focused && <button type="button" className="v3-shell-button v3-focus-exit" aria-keyshortcuts="Escape" onClick={() => setFocusOn(false)} data-testid="v3-focus-exit">{T.focusModeLeave}</button>}
        {!phone && <Rail props={navProps} menu={menu} side={settings.leftHanded ? 'left' : 'right'} />}
        <div className="v3-shell-column">
          <TopBar
            layout={layout}
            place={place}
            counts={content.photos > 0 ? say('shootCounts', { photos: photoCountWords(content.photos), picks: content.picks }) : null}
            project={openProjectName}
            onBack={phone && backPlace(place) ? back : null}
            backLabel={T.back}
            saveState={layout === 'tablet' ? snapshot.saveState ?? null : null}
            onRetrySave={retryPhotoSave}
            // Phone Edit (owner, 1 Dec): Undo, Redo and Share move up into the top bar, so the photo gets the thumb row's room.
            undo={phone && !phoneEditTop ? null : undo}
            titleSlot={setTitleSlot}
            toolSlot={phone ? undefined : setToolSlot}
            primarySlot={phone && !phoneEditTop ? null : setPrimarySlot}
            menu={menu}
          />
          {phone && !phoneEditTop && snapshot.saveState && <div className="v3-phone-photo-save">
            <SavedLine state={snapshot.saveState} onRetry={retryPhotoSave} />
          </div>}
          <div className="v3-stage-area">
            <main ref={main} className="v3-main" id="v3-main" tabIndex={-1} aria-label={placeName(place)}>
                  {place === 'add' && relink.view && relink.view.projectId === projects.state.activeId && (
                    <>
                      <ConnectToOpen kinds={drivesToConnect(relink.view.missing, new Set(DRIVES.filter((kind) => driveStates[kind] === 'signedIn')))} onConnect={() => openSettingsAt('v3-set-drives')} />
                    <RelinkCard view={relink.view} canFind={relink.canFind} onRelink={() => { void relink.relink(); }} onAllow={allowAccess} onAnswer={relink.answer} onHide={relink.hide} />
                    </>
                  )}
                  <input hidden type="file" ref={restoreInput} accept=".json,application/json" data-testid="v3-restore-backup-file"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = '';
                      if (file) void restoreBackup(file);
                    }} />
                  {place === 'add' && (
                    <AddScreen
                      snapshot={snapshot}
                      onAddPhotos={() => pickers.current?.openFiles()}
                      onAddFolder={() => pickers.current?.openFolder()}
                      onAddLinked={addFiles}
                      shoot={<LiveShootCard live={live} onShowChoose={() => go('choose')} />}
                      projectCount={projects.state.projects.length}
                      onConnectDrive={() => openSettingsAt('v3-set-drives')}
                      onCarryOn={content.photos > 0 ? () => go('choose') : undefined}
                      onCarryOnEdit={content.photos > 0 ? () => go('edit') : undefined}
                      insightsSlot={content.photos > 0 ? (
                        <HomeInsights photos={snapshot.photos} activeProjectId={openRecord?.id}
                          onSeeSubjects={() => { saveGroupBy('subjects'); go('choose'); }}
                          onSeePlaces={() => { saveGroupBy('place'); go('choose'); }} />
                      ) : undefined}
                      onForget={content.photos > 0 ? () => { relink.cancel(); engine.clear(); engine.setBackupProject?.(null); projects.activate(null); setPlace('add'); } : undefined}
                      carryOn={carryOn}
                      onSaveXmp={content.photos > 0 ? () => { void saveSidecars(carryOn?.name ?? ''); } : undefined}
                      project={openProjectName}
                      newProjectName={say('projectDefaultName', { date: shortDate(Date.now(), language) })}
                      // From an empty Add too (release walkthrough, 1 Dec): name the shoot first, then pick its photos.
                      onNewProject={(name) => { newProject(name); pickers.current?.openFiles(); }}
                      projects={<ProjectsHome
                      state={projects.state}
                      photosOpen={content.photos}
                      greeting={greeting}
                      showHint={hintOn && account.known && accountHintWanted(account.profile)}
                      onNew={newProject}
                      onOpen={openProject}
                      onRename={projects.rename}
                      onBackUp={engine.backupProject && !snapshot.importing && !relink.view?.missing.length ? (id) => { void backUpProject(id); } : undefined}
                      onRemovedPhotos={setRemovedProjectId}
                      onRestoreBackup={() => restoreInput.current?.click()}
                      onRemove={(id) => {
                        const name = projects.state.projects.find((p) => p.id === id)?.title ?? '';
                        projects.remove(id);
                        relink.forget(id, true);
                        tell('info', say('msgProjectRemoved', { name }));
                      }}
                      onRestore={(id) => {
                        const name = projects.state.deleted?.find((p) => p.id === id)?.title ?? '';
                        projects.restore(id);
                        tell('done', say('msgProjectRestored', { name }));
                      }}
                      onPurge={(id) => { projects.purge(id); relink.forget(id); }}
                      onSort={projects.sort}
                      onSignIn={() => setSheet('account')}
                      onDismissHint={() => { dismissAccountHint(); setHintOn(false); }}
                    />}
                    />
                  )}
                  {place === 'choose' && <ChooseScreen engine={engine} snapshot={snapshot} startId={currentPhoto} onCurrent={setCurrentPhoto} follow={liveLatest} clientPicks={clientPicks}
                    onEdit={(id) => { if (id) setCurrentPhoto(id); go('edit'); }} />}
                  {place === 'edit' && <EditScreen engine={engine} snapshot={snapshot} startId={currentPhoto} onCurrent={setCurrentPhoto} onRemovePhoto={projects.state.activeId ? removePhoto : undefined} onChoose={() => go('choose')} onExport={() => go('share')} focusMode={focused} onFocusMode={setFocusOn} />}
                  {place === 'share' && <ExportScreen engine={engine} snapshot={snapshot} startId={currentPhoto} onCurrent={setCurrentPhoto} projectId={projects.state.activeId} projectTitle={projectTitle.current(projects.state.activeId)} />}
            </main>
            <MessageStack state={messages.state} onDismiss={messages.dismiss} onPause={messages.pause} />
          </div>
          {phone && !phoneEditTop && <ThumbRow undo={undo} primarySlot={setPrimarySlot} />}
          <CloudOfferCard snapshot={snapshot} onSettings={() => openSettingsAt('v3-set-cloud')} />
          <div className="v3-jobs-band">
            <JobsBar view={jobs} messages={messages.state} engine={engine} open={receiptsOpen} compact={phone} marker={marker}
              onToggle={() => runShell('jobs.toggle')} desktopPhotoSave={desktopPhotoSave} />
            {phoneEditTop && snapshot.saveState && <div className="v3-phone-edit-jobs-save">
              <SavedLine state={snapshot.saveState} onRetry={retryPhotoSave} />
            </div>}
          </div>
          {phone && <TabBar props={navProps} />}
        </div>
        <CommandSearch open={sheet === 'search'} onClose={() => setSheet(null)} onRun={(id) => run(id)} isMac={isMac} registered={registered} />
        <SettingsSheet open={sheet === 'settings'} about={aboutPart} onClose={() => setSheet(null)} isMac={isMac} gamepadName={gamepadName} engine={engine}
          layout={layout} tab={settingsTab} onTab={setSettingsTab} keyboard={keyboard}
          // Settings › Auto Correct (camera and lens names, #2210): its own tab.
          autoCorrect={<AutoCorrectSection />}
          // Settings › Files: Copy to (preview, off by default). Only where it can run (the desktop app on a computer), so the
          // tab is not shown empty elsewhere.
          files={canCopyOriginals() ? <CopyToSection /> : null}
          usage={proOn ? <UsageSection signedIn={account.profile !== null} onTopUp={() => setSheet('pro')} /> : null}
          onLearnt={(text) => tell('done', text)}
          learning={<EditLearningSection signedIn={account.profile !== null} onSignIn={() => setSheet('account')} onDone={(text) => tell('done', text)} />}
          account={<AccountSection greetingName={account.profile ? (nameOf ?? '') : null} online={online} onSignIn={() => setSheet('account')} onSignOut={signOut}
            proOn={proOn} onPlans={() => setSheet('pro')}
            plans={<PlanSection state={plan} onSignIn={() => setSheet('account')} onUpgrade={() => setSheet('pro')} onTopUp={() => setSheet('pro')} />} />} sync={<SyncSection view={sync} />} />
        <AccountSheet open={sheet === 'account'} online={online} greeting={greeting} onClose={() => setSheet(null)}
          onSignedIn={account.reread} onCarryOn={carryOnAfterSignIn} />
        {proSheetOn && <ProSheet open={sheet === 'pro'} online={online} signedIn={account.profile !== null} onClose={() => { setSheet(null); planSync.refresh(); }} onSignIn={() => setSheet('account')} />}
        <Sheet open={sheet === 'jobs'} title={T.jobsLabel} onClose={() => setSheet(null)} testId="v3-jobs-sheet">
          <JobsList view={jobs} messages={messages.state} engine={engine} />
        </Sheet>
        {removedProject && <RemovedPhotos name={removedProject.title} rows={removedProject.removedPhotos ?? []}
          onClose={() => setRemovedProjectId(null)} onRestore={restoreRemoved} />}
        <FilePickers ref={pickers} onFiles={addFiles} onFailed={addFailed} onUnreadable={addUnreadable} onListing={onListing} />
        <div className="v3-sr-only" role="status" aria-live="polite">{status}</div>
        {dragging && <div className="v3-drop" aria-hidden="true"><p>{T.dropHere}</p></div>}
      </div>
    </ShellContext.Provider>
  );
}

/** Brings a heading into view once the sheet or place that holds it has drawn. */
function scrollToSoon(id: string) {
  window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }), 50);
}

/**
 * Photos or a folder dropped anywhere on the page are added. Only drags that carry files show the drop sign. Where this
 * app keeps where photos are (`remember`) and the browser hands a drop's handles over (Chromium), they are kept, so the
 * project reopens dropped photos too; otherwise the plain files are added, as before.
 */
function useDropAnywhere(addFiles: (files: readonly (File | V3LinkedFile)[]) => void, setDragging: (on: boolean) => void, remember: boolean) {
  useEffect(() => {
    let depth = 0;
    const enter = (event: DragEvent) => { if (!dragHasFiles(event)) return; event.preventDefault(); depth += 1; setDragging(true); };
    const over = (event: DragEvent) => { if (!dragHasFiles(event)) return; event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; };
    const leave = (event: DragEvent) => { if (!dragHasFiles(event)) return; depth = Math.max(0, depth - 1); if (depth === 0) setDragging(false); };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer || !dragHasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      // Both are started now: the browser empties the drop once this handler returns.
      const handles = remember ? handlesFromDrop(event.dataTransfer) : null;
      const plain = dropReader(event.dataTransfer);
      void (async () => {
        const kept = handles ? await handles : null;
        addFiles(kept ?? await plain());
      })();
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [addFiles, setDragging, remember]);
}
