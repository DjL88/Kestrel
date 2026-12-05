/**
 * Choose (package P4): one cull pass, as in the owner-approved wireframe.
 * - Header: the shoot's counts in words, and a thin measuring bar while photos are being read.
 * - Filter bar, all visible (no hidden menu): one Show select (tiers, decisions, picks, stars, camera rating) with counts,
 *   Sort, "Stack bursts", search and the Subject select. "After deciding, go to the next photo" sits in "This photo".
 * - Group by: one select (Parts of the day, Subjects, Camera, Lens, Place, None). Each group can be renamed, split and
 *   merged (src/core/shootGroups.ts); names are kept in this browser. Subjects groups by what each photo shows when the
 *   subject labels pack ran ("Birds · 3 kinds", "Aircraft", a species when every sure one agrees), else by look-alike
 *   subjects (approximate); the pack's one-line consent shows there on first use.
 * - A Subjects list at the end of the filter row (only when something was found): pick a kind to show only those photos.
 * - Any photo opens in Edit: double-click, Enter, or "Edit" in its menu (right-click, long press, Shift+F10). A photo
 *   that is not a pick yet is added to the picks first, and a short message says so.
 * - After measuring, one calm summary line: photos · best · held for you · best light (unknown items left out).
 * - The windowed grid (captions under each thumbnail, never on it), "This photo" in a docking panel on a computer, the
 *   large view (Space), the focus check at 100% (Z), a burst's top three side by side at 100% (B) and "Edit my best"
 *   with its −/+ stepper.
 * - On a phone: a three-column grid, a tap opens the photo full screen with the decisions under it, up/down or ▲ ▼ change
 *   photo, Select (or a long press) chooses several, and the primary sits in the thumb row above the tab bar.
 * - V2's culling refinements, simpler (1 Dec 2026): Undo and Redo for every decision here (Ctrl/Cmd+Z and the top bar;
 *   a decision on several ticked photos is one step, choiceUndo.ts), Search by file name, camera or lens (Ctrl/Cmd+F),
 *   Stars ★1+ … ★5 (yours, else the camera's) and Undecided in the ⋯ menu, N / Shift+N for the next or previous
 *   undecided photo, and "Move on after a decision" (off unless turned on).
 * Nothing here decides on its own: only the person's buttons and keys keep or set aside a photo.
 */
import { shotCount } from '../../core/capturePairs';
import { cullAheadIds } from '../../core/cullAhead';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { V3Engine, V3Photo, V3Snapshot } from '../contract';
import type { GroupBy, GroupEdit, ShootGroup } from '../../core/shootGroups';
import { mergeEdit, renameEdit, splitAtEdit, splitOffEdit } from '../../core/shootGroups';
import { BurstCompare } from './BurstCompare';
import { ChoiceUndo } from './choiceUndo';
import { BulkActions, type BulkAsk } from './BulkActions';
import { copiedEdit, setCopiedEdit } from './editClipboard';
import { applyEditsToPhotos } from './bulk';
import { DEFAULT_EDIT_PARTS } from '../engine/editParts';
import { CombineActions } from './CombineActions';
import { useV3Settings } from './settings';
import { BurstBar } from './BurstStrip';
import { burstView, shootLine, type BurstView, type ShootLineItem } from './burstView';
import { ChooseGrid, type GridSection } from './ChooseGrid';
import { Sheet } from './Sheet';
import { ChooseMenu, commonValue, offersEditNext, type ChooseMenuAction, type ChooseMenuSeveral } from './ChooseMenu';
import {
  chooseGrouping, chooseSections, editsFromKeys, editsToKeys, groupName, groupStats, loadGroupBy, loadGroupEdits, saveGroupBy, saveGroupEdits,
} from './chooseGroups';
import { moveInSections, sectionOf, type SectionLayout } from './chooseLayout';
import { DockLayout } from './dock/DockLayout';
import {
  CAMERA_FILTERS, CHOOSE_CHIPS, CHOOSE_SORTS, MORE_FILTERS, STAR_FILTERS, filterCounts, nextUndecided, searchPhotos, visiblePhotos,
  type ChooseFilter, type ChooseSort, isEditing,
} from './filters';
import { recordingEngine, type CullStep } from './cullHistory';
import { FocusCheck } from './FocusCheck';
import { zoomStep } from './gestures';
import { Icon } from './Icons';
import { chooseKeyAction } from './keys';
import { cullStarted } from './cullPaint';
import { keyContext } from './keyContext';
import { LargeView } from './LargeView';
import { shouldFollow } from '../../core/liveShoot';
import { Loupe } from './Loupe';
import { PickBar } from './PickBar';
import { SelectionEdit } from './SelectionEdit';
import { FIT, useZoom } from './PictureFrame';
import { peekView, useShareView } from './share/shareView';
import { useRegisterCommands, useSay, useShellLayout } from './shellContext';
import { rateCommands } from './input/commands';
import { tileDomId } from './Tile';
import { collectionCounts, keywordCounts, matchesTagFilter } from '../../core/keywordsCollections';
import { T, num, photoCount, say, type TextKey } from './text';
import { appDateFormat } from './displayFormat';
import { useMedia } from './useMedia';
import { useSubjectLooks } from './useSubjectLooks';
import { kindCounts, type SubjectKind } from '../../core/subjectKinds';
import { groupWords, hasSpeciesGuess, pluralSpecies, useSpeciesNames } from './subjectWords';
import { PackConsentLine } from './PacksSection';
import { shootKinds, subjectChipWords } from './chooseGroups';
import { notYetPicked, type ClientPicked } from './clientPicksChoose';
import { ClientPicksBar } from './ClientPicksBar';
import './choose.css';

const FILTER_WORD: Record<ChooseFilter, TextKey> = {
  best: 'chFilterBestBursts', good: 'chFilterGood', review: 'chFilterLook', yours: 'chFilterYours', all: 'chFilterAll',
  kept: 'chFilterKept', setAside: 'chFilterSetAside', undecided: 'chFilterUndecided', picks: 'chFilterPicked',
  stars1: 'chCam1', stars2: 'chCam2', stars3: 'chCam3', stars4: 'chCam4', stars5: 'chCam5',
  camera1:'chCam1', camera2: 'chCam2', camera3: 'chCam3', camera4: 'chCam4', camera5: 'chCam5', cameraRejected: 'chCamRejected',
};
const FILTER_TIP: Partial<Record<ChooseFilter, TextKey>> = {
  best: 'chTipBestBursts', good: 'chTipGood', review: 'chTipLook', yours: 'chTipYours', picks: 'chTipPicked', all: 'chTipAll',
  undecided: 'chTipUndecidedFilter',
};

/** Move on after Keep or Set aside: off unless the person turns it on; kept in this browser. */
const MOVE_ON_KEY = 'inflight.v3.choose.moveOn';
function loadMoveOn(): boolean {
  try { return globalThis.localStorage?.getItem(MOVE_ON_KEY) === '1'; } catch { return false; }
}
function saveMoveOn(on: boolean) {
  try { globalThis.localStorage?.setItem(MOVE_ON_KEY, on ? '1' : '0'); } catch { /* kept for this window only */ }
}
const SORT_WORD: Record<ChooseSort, TextKey> = { shoot: 'chSortShoot', time: 'chSortTime', rating: 'chSortRating', best: 'chSortBest' };
const GROUP_BY: readonly { by: GroupBy; word: TextKey }[] = [
  { by: 'parts', word: 'chByParts' }, { by: 'subjects', word: 'chBySubjects' }, { by: 'none', word: 'chByNone' },
];
/** Group by the file's own camera, lens or GPS place: all six ways sit in the one "Group by" select. */
const GROUP_BY_MORE: readonly { by: GroupBy; word: TextKey; tip: TextKey }[] = [
  { by: 'camera', word: 'chByCamera', tip: 'chTipGroupByFile' }, { by: 'lens', word: 'chByLens', tip: 'chTipGroupByFile' },
  { by: 'place', word: 'chByPlace', tip: 'chTipGroupByPlace' },
];

/** Six ways to group, in one select (a control with five or more options is a select). */
const GROUP_BY_ALL: readonly { by: GroupBy; word: TextKey }[] = [
  ...GROUP_BY.slice(0, 2), ...GROUP_BY_MORE.map(({ by, word }) => ({ by, word })), GROUP_BY[2],
];

export { groupWords } from './subjectWords';
const clock = (() => {
  try { return appDateFormat({ hour: '2-digit', minute: '2-digit' }); } catch { return null; }
})();
function timeRange(group: ShootGroup): string {
  if (!clock || group.startAt === null) return '';
  const from = clock.format(group.startAt), to = group.endAt !== null ? clock.format(group.endAt) : from;
  return from === to ? from : `${from}–${to}`;
}

/** One item of the summary line in words; an item that cannot be said (no clock) is left out. */
function summaryWord(item: ShootLineItem): string {
  switch (item.key) {
    case 'ssTotal': return photoCount(item.count);
    case 'ssBest': return say('ssBest', { count: item.count });
    case 'ssHeld': return say('ssHeld', { count: item.count });
    case 'ssLight': return clock ? say('ssLight', { time: clock.format(item.at) }) : '';
    default: return '';
  }
}

export function ChooseScreen({ engine: rawEngine, snapshot, onEdit, startId = null, onCurrent, follow = null, clientPicks = null }: {
  /** The client's favourites and approvals from links sent from this shoot (Export › Send to a client), or null. */
  clientPicks?: ClientPicked | null;
  engine: V3Engine;
  snapshot: V3Snapshot;
  onEdit: (id?: string) => void;
  /** The photo you were on in Edit or Share: Choose opens with it selected. */
  startId?: string | null;
  onCurrent?: (id: string) => void;
  /** Shoot tethered: the newest frame. Choose moves on to it while the person is on the newest one (or on none). */
  follow?: string | null;
}) {
  // Choose's decisions, stars and picks can be undone (choiceUndo.ts): every child gets the recording engine.
  const choiceUndo = useMemo(() => new ChoiceUndo(rawEngine), [rawEngine]);
  const engine = useMemo(() => choiceUndo.wrap(rawEngine), [choiceUndo, rawEngine]);
  // Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z, and the top bar's Undo and Redo (shown in Choose once these are registered).
  useRegisterCommands({
    'edit.undo': (phase) => { if (phase !== 'press') return; const n = choiceUndo.undo(); if (n > 1) tell('done', say('bulkUndone', { count: n })); },
    'edit.redo': (phase) => { if (phase !== 'press') return; choiceUndo.redo(); },
  });
  const tell = useSay();
  const shellPhone = useShellLayout() === 'phone';
  const narrow = useMedia('(max-width: 760px)');
  const phone = shellPhone || narrow;

  const [filter, setFilter] = useShareView<ChooseFilter>('choose.filter', 'all');
  const [subjectKind, setSubjectKind] = useState<SubjectKind | null>(null);
  const [sort, setSort] = useState<ChooseSort>('shoot');
  const [stackBursts, setStackBursts] = useShareView('choose.stack', true);
  const [openBurst, setOpenBurst] = useShareView<string | null>('choose.burst', null);
  const [compare, setCompare] = useState<BurstView | null>(null);
  const [groupBy, setGroupByState] = useState<GroupBy>(loadGroupBy);
  // Combine… (panorama, focus stack) is a preview: offered only with Settings › Combine photos on.
  const { combinePhotos } = useV3Settings();
  // Kept by each photo's lasting key (file name, size, capture time), turned into this session's photo ids here.
  const [storedEdits, setStoredEdits] = useState<GroupEdit[]>(loadGroupEdits);
  const edits = useMemo(() => editsFromKeys(storedEdits, snapshot.photos), [storedEdits, snapshot.photos]);
  const photosNow = useRef(snapshot.photos);
  photosNow.current = snapshot.photos;
  const [selectedId, setSelectedId] = useState<string | null>(() => (startId && snapshot.photos.some((p) => p.id === startId) ? startId : null));
  const [reveal, setReveal] = useState<{ id: string } | null>(() => (selectedId && !peekView('choose.scroll') ? { id: selectedId } : null));
  const navigateTo = useCallback((id: string) => { setSelectedId(id); setReveal({ id }); }, []);
  useEffect(() => { if (selectedId) onCurrent?.(selectedId); }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [large, setLarge] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
  /** The photo menu asked the selection bar to open one of its forms (Paste only…, Set subject…). */
  const [bulkAsk, setBulkAsk] = useState<BulkAsk | null>(null);
  const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number } } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const renameInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!renaming) return;
    const frame = requestAnimationFrame(() => renameInput.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [renaming]);
  const [topIndex, setTopIndex] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<{ layout: SectionLayout | null; pageRows: number }>({ layout: null, pageRows: 3 });
  const anchor = useRef<string | null>(null);
  // Shoot tethered: the newest frame is selected as it lands, and the first one opens large; someone looking back at
  // an earlier frame is left where they are (core/liveShoot.ts shouldFollow).
  const followed = useRef<string | null>(null);
  useEffect(() => {
    if (!follow || follow === followed.current) return;
    const previous = followed.current;
    followed.current = follow;
    if (!shouldFollow(selectedId, previous)) return;
    setSelectedId(follow);
    anchor.current = follow;
    if (previous === null) setLarge(true);
  }, [follow]); // eslint-disable-line react-hooks/exhaustive-deps
  // The next or previous photo keeps the zoom and the spot (owner, 2 Dec 2026), as Lightroom Classic does.
  const [zoom, setZoom] = useZoom(large ? selectedId : null, true);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const [moveOn, setMoveOnState] = useState(loadMoveOn);
  const setMoveOn = (on: boolean) => { setMoveOnState(on); saveMoveOn(on); };
  // Every decision made in Choose (keys, menu, the selection bar, the large view, the burst compare) goes through the
  // undo-recording engine above (choiceUndo.ts, one Undo for Choose); this wrapper only tells "move on" what changed.
  const afterStep = useRef<(step: CullStep) => void>(() => {});
  const cull = useMemo(() => recordingEngine(engine, (step) => { afterStep.current(step); }), [engine]);

  const order = useMemo(() => new Map(snapshot.photos.map((photo, index) => [photo.id, index])), [snapshot.photos]);
  const orderOf = useCallback((photo: V3Photo) => order.get(photo.id) ?? 0, [order]);
  const byId = useMemo(() => new Map(snapshot.photos.map((photo) => [photo.id, photo])), [snapshot.photos]);
  const counts = useMemo(() => filterCounts(snapshot.photos), [snapshot.photos]);
  const settled = useMemo(() => shootKinds(snapshot.photos), [snapshot.photos]);
  const kinds = useMemo(() => kindCounts(snapshot.photos.map((photo) => settled.get(photo.id) ?? null)), [snapshot.photos, settled]);
  const kindShown = subjectKind && kinds.some((k) => k.kind === subjectKind) ? subjectKind : null;
  // Search by file name, camera and lens: before bursts fold, so a matching frame is never hidden behind its stack.
  const search = useMemo(() => searchPhotos(snapshot.photos, query), [snapshot.photos, query]);
  const [clientOnly, setClientOnly] = useState(false);
  // Keyword or collection filter (Lightroom-style catalogue sets): one select, only when some photo has either.
  const [tagPick, setTagPick] = useState('');
  const keywordList = useMemo(() => keywordCounts(snapshot.photos), [snapshot.photos]);
  const collectionList = useMemo(() => collectionCounts(snapshot.photos), [snapshot.photos]);
  const tagShown = tagPick && (tagPick.startsWith('k:') ? keywordList.some((k) => `k:${k.name}` === tagPick) : collectionList.some((c) => `c:${c.name}` === tagPick)) ? tagPick : '';
  const shown = useMemo(() => {
    // Every active filter runs before folding bursts: a matching non-cover frame must remain visible.
    // Keep the selected cover only while it still matches, even when the ranking changes in the background.
    return visiblePhotos(snapshot.photos, filter, stackBursts, openBurst, selectedId, (photo) =>
      (!search || search.ids.has(photo.id))
      && (!tagShown || matchesTagFilter(photo, tagShown))
      && (!kindShown || settled.get(photo.id) === kindShown)
      && (!clientOnly || !clientPicks || clientPicks.ids.has(photo.id)));
  }, [snapshot.photos, search, filter, stackBursts, openBurst, kindShown, tagShown, selectedId, clientOnly, clientPicks, settled]);
  // Cull-first: the photo on screen and the next frames in viewing order are measured before the rest of the import.
  useEffect(() => { engine.setCullAhead?.(cullAheadIds(shown.map((p) => p.id), selectedId)); }, [engine, shown, selectedId]);
  const subjects = useSubjectLooks(snapshot.photos, groupBy === 'subjects');
  const grouping = useMemo(() => chooseGrouping(snapshot.photos, groupBy, edits, subjects.looks), [snapshot.photos, groupBy, edits, subjects.looks]);
  const sections = useMemo(() => chooseSections(shown, grouping, sort, orderOf), [shown, grouping, sort, orderOf]);
  const flat = useMemo(() => sections.flatMap((section) => section.photos), [sections]);
  const words = useMemo(groupWords, []);
  // V2's translated species names, loaded once a species is named; group names re-render when they arrive.
  const speciesNames = useSpeciesNames(useMemo(() => snapshot.photos.some(hasSpeciesGuess), [snapshot.photos]));
  const gridSections = useMemo<GridSection[]>(() => sections.map(({ group, photos }) => {
    const label = groupName(group, words, pluralSpecies);
    const stats = groupStats(group, byId);
    const meta = [timeRange(group), say('chGroupMeta', { photos: photoCount(stats.count), best: stats.best })].filter(Boolean).join(' · ');
    return { id: group.id, label, meta, approximate: group.approximate, photos, ariaLabel: say('chGroupLabel', { name: label, photos: photoCount(stats.count) }) };
  }), [sections, words, byId, speciesNames]);

  const selected = selectedId ? byId.get(selectedId) ?? null : null;
  const selectedIndex = selected ? flat.findIndex((photo) => photo.id === selected.id) : -1;

  // The selected photo's screen-size preview for the side panel and the large view; its two neighbours are made next.
  const previousId = selectedIndex > 0 ? flat[selectedIndex - 1].id : null;
  const nextId = selectedIndex >= 0 ? flat[selectedIndex + 1]?.id ?? null : null;
  const selectedMeasured = selected?.stage === 'measured';
  useEffect(() => {
    if (!selectedId || !selectedMeasured) return;
    void engine.screenPreview(selectedId, [nextId, previousId].filter((n): n is string => Boolean(n)));
  }, [engine, selectedId, selectedMeasured, previousId, nextId]);

  // The group the bar acts on: the selected photo's, else the first one in view.
  const layout = layoutRef.current.layout;
  const currentGroup = useMemo(() => {
    const index = selectedIndex >= 0 ? selectedIndex : topIndex;
    if (!layout || index < 0) return sections[0]?.group ?? null;
    const at = sectionOf(layout, index);
    return at >= 0 ? sections[at]?.group ?? null : sections[0]?.group ?? null;
  }, [layout, selectedIndex, topIndex, sections]);
  const groupAt = currentGroup ? grouping.groups.findIndex((g) => g.id === currentGroup.id) : -1;
  const nextGroup = groupAt >= 0 ? grouping.groups[groupAt + 1] ?? null : null;
  const previousGroup = groupAt > 0 ? grouping.groups[groupAt - 1] : null;

  const focusGrid = useCallback(() => requestAnimationFrame(() => gridRef.current?.focus({ preventScroll: true })), []);
  const onLayout = useCallback((next: SectionLayout, viewportHeight: number) => {
    layoutRef.current = { layout: next, pageRows: Math.max(1, Math.floor(viewportHeight / Math.max(1, next.geometry.rowHeight))) };
  }, []);

  const addEdit = useCallback((edit: GroupEdit | null, message?: string) => {
    if (!edit) return false;
    const stored = editsToKeys([edit], photosNow.current);
    if (!stored.length) return false;
    setStoredEdits((now) => { const next = [...now, ...stored]; saveGroupEdits(next); return next; });
    if (message) tell('done', message);
    return true;
  }, [tell]);
  const setGroupBy = (by: GroupBy) => { setGroupByState(by); saveGroupBy(by); setRenaming(null); };

  const toggleCheck = useCallback((id: string) => {
    setChecked((now) => { const next = new Set(now); if (next.has(id)) next.delete(id); else next.add(id); return next; });
    anchor.current = id;
  }, []);
  const clearSelection = useCallback(() => { setChecked(new Set()); setSelecting(false); anchor.current = null; }, []);

  const onSelect = useCallback((id: string, how: { range: boolean; toggle: boolean }) => {
    if (how.range && anchor.current) {
      const a = flat.findIndex((p) => p.id === anchor.current), b = flat.findIndex((p) => p.id === id);
      if (a >= 0 && b >= 0) {
        const [from, to] = a < b ? [a, b] : [b, a];
        setChecked((now) => { const next = new Set(now); for (let i = from; i <= to; i += 1) next.add(flat[i].id); return next; });
        setSelectedId(id);
        return;
      }
    }
    if (how.toggle || selecting) { toggleCheck(id); setSelectedId(id); return; }
    anchor.current = id;
    setSelectedId(id);
    // A phone has no room beside the grid, so a tap opens the photo full screen with its decisions.
    if (phone) setLarge(true);
    else gridRef.current?.focus({ preventScroll: true });
  }, [flat, selecting, toggleCheck, phone]);

  /** One photo on or back; the id it moved to (null when there is none). */
  const stepPhoto = useCallback((by: 1 | -1): string | null => {
    const next = Math.max(0, Math.min(flat.length - 1, (selectedIndex < 0 ? 0 : selectedIndex + by)));
    if (!flat[next]) return null;
    navigateTo(flat[next].id);
    return flat[next].id;
  }, [flat, selectedIndex, navigateTo]);
  const closeLarge = useCallback(() => { setLarge(false); focusGrid(); }, [focusGrid]);
  const closeFocus = useCallback(() => { setFocusOpen(false); focusGrid(); }, [focusGrid]);
  /** Opening a burst shows its top three at 100%; its frames also open in the grid, for after. */
  const toggleBurst = useCallback(() => {
    if (compare) { setCompare(null); focusGrid(); return; }
    if (!selected || selected.groupSize <= 1) return;
    if (!stackBursts) setStackBursts(true);
    setOpenBurst(selected.groupId);
    setLarge(false);
    setFocusOpen(false);
    setCompare(burstView(photosNow.current, selected.groupId));
  }, [selected, stackBursts, compare, focusGrid]);
  /** Every frame of a burst shown in place (the bar above the grid lists them with rank and decision); fold goes back. */
  const expandBurst = useCallback((groupId: string) => {
    if (!stackBursts) setStackBursts(true);
    setOpenBurst(groupId);
  }, [stackBursts]);
  const foldBurst = useCallback(() => { setOpenBurst(null); focusGrid(); }, [focusGrid]);
  // A burst's id can change while its ranking settles (the shoot is regrouped after each measurement). An open burst
  // whose id no longer names a burst follows the selected photo to its burst's new id, so it never closes by itself
  // (CI saw the bar vanish after "Show all"); with no burst to follow, it folds.
  const openMembers = useMemo(() => (openBurst ? snapshot.photos.filter((p) => p.groupId === openBurst).length : 0), [openBurst, snapshot.photos]);
  useEffect(() => {
    if (!openBurst || openMembers > 1) return;
    setOpenBurst(selected && selected.groupSize > 1 ? selected.groupId : null);
  }, [openBurst, openMembers, selected]);
  const onExpand = useCallback((id: string) => {
    const photo = byId.get(id);
    if (!photo || photo.groupSize <= 1) return;
    navigateTo(id);
    anchor.current = id;
    expandBurst(photo.groupId);
  }, [byId, expandBurst, navigateTo]);
  const closeCompare = useCallback((currentId: string | null) => {
    setCompare(null);
    if (currentId) { navigateTo(currentId); anchor.current = currentId; }
    focusGrid();
  }, [focusGrid, navigateTo]);
  /** Any photo opens in Edit; one that is not a pick yet joins the picks first (and the message says so). */
  const openInEdit = useCallback((id?: string) => {
    const photo = id ? byId.get(id) : selected;
    if (!photo) return;
    if (photo.stage === 'unreadable') { tell('info', T.cmCannotEdit); return; }
    if (!photo.picked) {
      engine.setPicked(photo.id, true);
      tell('done', T.cmAddedToPicks);
    }
    engine.setFocus(photo.id);
    onEdit(photo.id);
  }, [byId, selected, engine, onEdit, tell]);
  const onOpen = useCallback((id: string) => { setSelectedId(id); openInEdit(id); }, [openInEdit]);
  const onMenu = useCallback((id: string, at: { x: number; y: number }) => { setSelectedId(id); anchor.current = id; setMenu({ id, at }); }, []);
  const closeMenu = useCallback(() => { setMenu(null); focusGrid(); }, [focusGrid]);
  const onMenuAction = useCallback((action: ChooseMenuAction) => {
    const id = menu?.id;
    setMenu(null);
    if (!id) return;
    // Right-clicked on one of several ticked photos: the menu's choice is for all of them.
    const on = checked.size > 1 && checked.has(id) ? [...checked] : [id];
    switch (action.type) {
      case 'edit': openInEdit(id); return;
      case 'large': setSelectedId(id); setLarge(true); return;
      // To the front of Edit's queue (the engine's editNow), said in the usual message, nothing over the photo.
      case 'editNext': engine.editNow(id); tell('info', T.msgEditNext); break;
      // Only from the person's click on Keep, Set aside or Undecided in the menu; each is one Undo step.
      case 'decision': cull.group(() => { for (const one of on) cull.setDecision(one, action.value); }); break;
      case 'rating': cull.group(() => { for (const one of on) cull.setRating(one, action.value); }); break;
      case 'copyEdit': setCopiedEdit(id); tell('info', T.msgEditCopied); break;
      case 'pasteEdit': {
        const from = copiedEdit();
        if (!from) break;
        const result = applyEditsToPhotos(engine, from, on, DEFAULT_EDIT_PARTS);
        tell(result.count ? 'done' : 'info', result.count ? say('bulkApplyDone', { count: result.count }) : T.bulkNothingChanged);
        break;
      }
      case 'pasteOnly': setBulkAsk((now) => ({ form: 'edits', n: (now?.n ?? 0) + 1, from: copiedEdit() })); return;
      case 'subject': setBulkAsk((now) => ({ form: 'subject', n: (now?.n ?? 0) + 1, from: null })); return;
      case 'clear': clearSelection(); break;
      case 'burst': toggleBurst(); return;
      case 'select': setSelecting(true); toggleCheck(id); break;
      default: break;
    }
    focusGrid();
  }, [menu, openInEdit, cull, toggleCheck, focusGrid, toggleBurst, checked, engine, tell, clearSelection]);

  /** The menu for several ticked photos: what they share, and the edit copied to paste. */
  const several = useMemo((): ChooseMenuSeveral | null => {
    if (!menu || checked.size < 2 || !checked.has(menu.id)) return null;
    const photos = [...checked].map((one) => byId.get(one)).filter((p): p is V3Photo => Boolean(p));
    const from = copiedEdit();
    const source = from ? byId.get(from) : undefined;
    return {
      count: checked.size,
      decision: commonValue(photos.map((p) => p.decision)),
      rating: commonValue(photos.map((p) => Math.round(p.rating || 0))),
      pasteFrom: source?.edit.recipe ? { id: source.id, name: source.name } : null,
    };
  }, [menu, checked, byId]);

  /** A decision for the ticked photos when there are any, else the selected one. */
  const targets = useCallback(() => (checked.size > 0 ? [...checked] : selected ? [selected.id] : []), [checked, selected]);

  // ---------------------------------------------------------------- Undo, Redo, next undecided, move on
  /** Go to the next (or previous) undecided photo in the order shown; at the end, say so and stay. */
  const stepUndecided = useCallback((delta: 1 | -1, from: string | null) => {
    const next = nextUndecided(flat, from, delta);
    if (next) { navigateTo(next.id); anchor.current = next.id; return true; }
    tell('info', T.chNoneUndecided);
    return false;
  }, [flat, tell, navigateTo]);
  /** After one Keep or Set aside on the selected photo, with Move on turned on: the next undecided photo. */
  afterStep.current = (step) => {
    if (!moveOn || compare || focusOpen || step.changes.length !== 1) return;
    const [change] = step.changes;
    if (change.id !== selectedId || change.after.decision === null || change.after.decision === change.before.decision) return;
    stepUndecided(1, change.id);
  };
  useRegisterCommands({
    'photo.nextToReview': (phase) => { if (phase === 'press') stepUndecided(1, selectedId); },
    'photo.prevToReview': (phase) => { if (phase === 'press') stepUndecided(-1, selectedId); },
  }, !renaming && !menu);

  // The desktop menu bar's Photo, Edit and View items (src/providers/v3MenuBridge.ts), and P, X and U when the grid does
  // not have the focus: the same decisions and stars as the grid's keys, on the ticked photos or else the selected one.
  // Not while a menu, a rename or the burst compare is open (each has its own keys).
  const idle = !menu && !renaming && !compare;
  // Only from the person's key or menu choice, as the grid's own keys (choose.test.ts checks every setDecision caller).
  const decide = (action: { value: 'keep' | 'reject' | null }) => (phase: 'press' | 'release') => {
    // Through the recorder (choiceUndo.ts): several ticked photos are one Undo step, and Move on hears of it.
    if (phase === 'press' && idle) cull.group(() => { for (const id of targets()) cull.setDecision(id, action.value); });
  };
  useRegisterCommands({
    'photo.keep': decide({ value: 'keep' }),
    'photo.setAside': decide({ value: 'reject' }),
    'photo.undecided': decide({ value: null }),
    ...rateCommands((stars) => { if (idle) cull.group(() => { for (const id of targets()) cull.setRating(id, stars); }); }),
    'photos.selectAll': (phase) => { if (phase === 'press' && idle) { setChecked(new Set(flat.map((p) => p.id))); setSelecting(true); } },
    'photos.selectNone': (phase) => { if (phase === 'press' && idle) clearSelection(); },
    'view.loupe': (phase) => { if (phase === 'press' && idle && selected) setLarge(true); },
  }, flat.length > 0);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (renaming || menu) return;
    // The menu key or Shift+F10 opens the selected photo's menu, under its tile.
    if ((event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) && selected && !large && !focusOpen) {
      event.preventDefault();
      const rect = document.getElementById(tileDomId(selected.id))?.getBoundingClientRect();
      onMenu(selected.id, rect ? { x: rect.left + 12, y: rect.top + Math.min(rect.height, 120) } : { x: 80, y: 120 });
      return;
    }
    const action = chooseKeyAction(event, keyContext(event.target));
    if (!action) return;
    if (focusOpen && action.type !== 'closeLarge' && action.type !== 'focusCheck' && action.type !== 'decision' && action.type !== 'rating') return;
    event.preventDefault();
    switch (action.type) {
      case 'decision': cull.group(() => { for (const id of targets()) cull.setDecision(id, action.value); }); break;
      case 'rating': cull.group(() => { for (const id of targets()) cull.setRating(id, action.value); }); break;
      case 'search': searchRef.current?.focus(); searchRef.current?.select(); break;
      case 'toggleLarge': if (large) closeLarge(); else if (selected) setLarge(true); break;
      case 'closeLarge':
        if (focusOpen) closeFocus();
        else if (large) closeLarge();
        else if (checked.size || selecting) clearSelection();
        else if (openBurst) foldBurst();
        break;
      case 'focusCheck': if (focusOpen) closeFocus(); else if (selected) setFocusOpen(true); break;
      case 'openEdit': openInEdit(); break;
      case 'selectAll': setChecked(new Set(flat.map((p) => p.id))); setSelecting(true); break;
      case 'zoom':
        if (large) setZoom((current) => { const scale = zoomStep(current.scale, action.direction); return scale <= 1 ? FIT : { scale, pan: current.pan }; });
        break;
      case 'toggleBurst': toggleBurst(); break;
      default: {
        // In the large view, every arrow steps one photo; in the grid, the arrows walk the grid on screen.
        if (large) {
          if (action.type === 'move') {
            const to = stepPhoto((action.dx || action.dy) > 0 ? 1 : -1);
            if (to && to !== selectedId) cullStarted(to, event.key, event.timeStamp);
          }
          break;
        }
        const current = layoutRef.current;
        if (!current.layout) break;
        const next = moveInSections(current.layout, selectedIndex, action, current.pageRows);
        if (next >= 0 && flat[next]) {
          // The benchmark's "next photo painted" clock (cullPaint.ts): from this key to the picture on screen.
          if (flat[next].id !== selectedId) cullStarted(flat[next].id, event.key, event.timeStamp);
          navigateTo(flat[next].id); anchor.current = flat[next].id;
        }
      }
    }
  };

  // ---------------------------------------------------------------- group bar actions
  const splitIn = checked.size === 0 && selectedIndex >= 0 && selected && currentGroup && currentGroup.photoIds.indexOf(selected.id) > 0
    ? currentGroup.id : null;
  const splitHere = (groupId: string) => {
    if (groupId !== splitIn || !selected || !addEdit(splitAtEdit(grouping, groupId, selected.id), T.chMsgSplit)) {
      tell('info', T.chMsgCannotSplit);
      return;
    }
    focusGrid();
  };
  const splitOff = () => {
    if (!currentGroup) return;
    if (addEdit(splitOffEdit(grouping, currentGroup.id, [...checked]), T.chMsgSplit)) clearSelection();
  };
  const merge = (other: ShootGroup | null) => { if (currentGroup && other) addEdit(mergeEdit(grouping, currentGroup.id, other.id), T.chMsgMerged); };

  const { total, measured, arriving, unreadable } = snapshot.counts;
  const heldForYou = counts.review;
  // [best-raw-pairs] a RAW + JPEG pair is one shot: the heading counts it once and says how many pairs there are.
  const { shots, pairs } = useMemo(() => shotCount(snapshot.photos), [snapshot.photos]);
  const measuringDone = total > 0 && arriving === 0 && !snapshot.importing;
  const summaryItems = useMemo(() => (measuringDone ? shootLine(snapshot.photos) : []), [measuringDone, snapshot.photos]);
  const summaryText = summaryItems.map(summaryWord).filter(Boolean).join(' · ');
  // The burst the bar above the grid is about: the one opened in place, else the selected photo's folded burst.
  const burstGroup = !stackBursts ? null : openBurst ?? (selected && selected.groupSize > 1 ? selected.groupId : null);
  const groupLabel = currentGroup ? groupName(currentGroup, words, pluralSpecies) : '';
  const renameGroup = renaming ? grouping.groups.find((group) => group.id === renaming) : undefined;
  const renameLabel = renameGroup ? groupName(renameGroup, words, pluralSpecies) : '';
  // A background grouping refinement can retire the open name; never leave Choose shortcuts blocked.
  useEffect(() => { if (renaming && !renameGroup) setRenaming(null); }, [renaming, renameGroup]);

  const grid = (
    <div className="v3-choose-grid">
      <ChooseGrid sections={gridSections} flat={flat} selectedId={selectedId} reveal={reveal} checked={checked} selecting={selecting || checked.size > 0}
        compact={phone} showHeaders={groupBy !== 'none'} onSelect={onSelect} onOpen={onOpen} onMenu={onMenu}
        openBurst={stackBursts ? openBurst : null} onExpand={stackBursts ? onExpand : undefined}
        focusRef={gridRef} onLayout={onLayout} onTopIndex={setTopIndex}
        onRenameGroup={setRenaming} splitGroupId={splitIn} onSplitGroup={splitHere} />
      <Sheet open={Boolean(renameGroup)} title={`${T.chRename} · ${renameLabel}`} onClose={() => setRenaming(null)} testId="v3-rename-group">
        {renameGroup && (
          <form key={renameGroup.id} className="v3-rename" onSubmit={(event) => {
            event.preventDefault();
            const value = new FormData(event.currentTarget).get('name');
            const name = typeof value === 'string' ? value.trim() : '';
            if (name) addEdit(renameEdit(grouping, renameGroup.id, name), say('chMsgRenamed', { name }));
            setRenaming(null);
          }}>
            <input ref={renameInput} name="name" className="v3-rename-input" defaultValue={renameGroup.name ?? ''} placeholder={renameLabel}
              aria-label={T.chRenameLabel} maxLength={60} />
            <button type="submit" className="v3-button">{T.chSave}</button>
            <button type="button" className="v3-button v3-quiet" onClick={() => setRenaming(null)}>{T.chCancel}</button>
          </form>
        )}
      </Sheet>
      {large && selected && (
        <LargeView engine={cull} photo={selected} index={selectedIndex} total={flat.length} zoom={zoom} onZoom={setZoom} onClose={closeLarge}
          onPrevious={() => stepPhoto(-1)} onNext={() => stepPhoto(1)} phone={phone} onBurst={toggleBurst} onEdit={() => openInEdit(selected.id)}
          moveOn={moveOn} onMoveOn={setMoveOn} />
      )}
      {focusOpen && selected && <FocusCheck engine={cull} photo={selected} onClose={closeFocus} />}
      {compare && <BurstCompare engine={cull} photos={byId} view={compare} phone={phone} onClose={closeCompare} />}
      {menu && byId.get(menu.id) && (
        <ChooseMenu photo={byId.get(menu.id)!} at={menu.at} showKeys={!phone} onAction={onMenuAction} onClose={closeMenu} several={several}
          editNext={offersEditNext(byId.get(menu.id)!, snapshot.photos.some((p) => isEditing(p.edit.status)))} />
      )}
    </div>
  );
  const panel = (
    <Loupe engine={cull} photo={selected} onOpenLarge={() => setLarge(true)} onFocusCheck={() => setFocusOpen(true)}
      onToggleBurst={toggleBurst} burstOpen={compare !== null} moveOn={moveOn} onMoveOn={setMoveOn} />
  );

  return (
    <div className={`v3-choose is-places${large ? ' is-large' : ''}${phone ? ' is-phone' : ''}`} onKeyDown={onKeyDown} data-testid="v3-choose">
      <div className="v3-choose-head">
        <h2 className="v3-count-heading">{photoCount(shots)}</h2>
        <p className="v3-progress-line" data-testid="v3-choose-summary">
          {summaryText
            ? <span title={T.ssTip} aria-label={`${T.ssLabel}: ${summaryText}`} data-testid="v3-shoot-summary">{summaryText}</span>
            : say('chHeader', { photos: photoCount(total), best: counts.best, look: heldForYou })}
          <span className="v3-muted"> · {arriving > 0 || snapshot.importing ? say('measuring', { done: measured, total }) : say('allMeasured', { total: measured })}</span>
          {unreadable > 0 && <span className="v3-muted"> · {say('unreadableCount', { count: unreadable })}</span>}
          {pairs > 0 && <span className="v3-muted" title={T.chTipPairsOnce} data-testid="v3-pairs-once"> · {say('chPairsOnce', { count: pairs })}</span>}
        </p>
        {clientPicks && clientPicks.ids.size > 0 && (
          <ClientPicksBar picked={clientPicks} only={clientOnly} onOnly={setClientOnly}
            toAdd={notYetPicked(snapshot.photos, clientPicks)} onAdd={(ids) => { for (const id of ids) rawEngine.setPicked(id, true); }} />
        )}
        {total > 0 && arriving > 0 && (
          <progress className="v3-progress" max={total} value={measured} aria-label={say('measuring', { done: measured, total })} />
        )}
      </div>

      <div className="v3-filters">
        <label className="v3-choose-filter">
          <span>{T.chFiltersLabel}</span>
          <select value={filter} data-testid="v3-choose-filter"
            title={FILTER_TIP[filter] ? T[FILTER_TIP[filter]!] : filter.startsWith('stars') ? T.chTipStars
              : filter.startsWith('camera') ? T.chTipCameraRating : undefined}
            onChange={(event) => setFilter(event.currentTarget.value as ChooseFilter)}>
            <option value="all">{T.chFilterAll} ({num(counts.all)})</option>
            {[...CHOOSE_CHIPS.filter(name => name !== 'all'), ...MORE_FILTERS].map(name => (
              <option key={name} value={name}>{T[FILTER_WORD[name]]} ({num(counts[name])})</option>
            ))}
            <optgroup label={T.chStarsHeading}>
              {STAR_FILTERS.map(name => (
                <option key={name} value={name}>{T.chStarsHeading}: {T[FILTER_WORD[name]]} ({num(counts[name])})</option>
              ))}
            </optgroup>
            <optgroup label={T.chCameraHeading}>
              {CAMERA_FILTERS.map(name => (
                <option key={name} value={name}>{T.chCameraHeading}: {T[FILTER_WORD[name]]} ({num(counts[name])})</option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="v3-check" title={T.chTipBursts}>
          <input type="checkbox" checked={stackBursts} onChange={(event) => { setStackBursts(event.currentTarget.checked); setOpenBurst(null); }} />
          <span>{T.chStackBursts}</span>
        </label>
        <label className="v3-choose-filter">
          <span>{T.chSortHeading}</span>
          <select value={sort} data-testid="v3-choose-sort" onChange={(event) => setSort(event.currentTarget.value as ChooseSort)}>
            {CHOOSE_SORTS.map((name) => <option key={name} value={name}>{T[SORT_WORD[name]]}</option>)}
          </select>
        </label>
        <input ref={searchRef} type="search" className="v3-choose-search" value={query} placeholder={T.chSearchPlaceholder}
          aria-label={T.chSearchLabel} title={T.chTipSearch} aria-keyshortcuts="Control+F Meta+F" maxLength={200} data-testid="v3-choose-search"
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setQuery(''); focusGrid(); }
            else if (event.key === 'Enter') { event.preventDefault(); focusGrid(); }
          }} />
        {/* Subjects found: one fixed-size control at the end of the row (owner, 4 Dec 2026), never a row of chips that
            pushes the grid down when results land. */}
        {(keywordList.length > 0 || collectionList.length > 0) && (
          <label className="v3-choose-filter" title={T.tipTagFilter} data-testid="v3-tag-filter">
            <span>{T.tagFilterLabel}</span>
            <select value={tagShown} data-testid="v3-tag-select" onChange={(event) => setTagPick(event.currentTarget.value)}>
              <option value="">{T.chFilterAll}</option>
              {keywordList.length > 0 && (
                <optgroup label={T.tagFilterKeywords}>
                  {keywordList.map(({ name, count }) => <option key={`k:${name}`} value={`k:${name}`}>{name} ({num(count)})</option>)}
                </optgroup>
              )}
              {collectionList.length > 0 && (
                <optgroup label={T.tagFilterCollections}>
                  {collectionList.map(({ name, count }) => <option key={`c:${name}`} value={`c:${name}`}>{name} ({num(count)})</option>)}
                </optgroup>
              )}
            </select>
          </label>
        )}
        {kinds.length > 0 && (
          <label className="v3-choose-filter v3-subject-chips" title={T.tipSubjectChip} data-testid="v3-subject-chips">
            <span>{T.subjectChipsLabel}</span>
            <select value={kindShown ?? ''} data-testid="v3-subject-select"
              onChange={(event) => setSubjectKind((event.currentTarget.value || null) as SubjectKind | null)}>
              <option value="">{T.chFilterAll}</option>
              {kinds.map(({ kind }) => { const chip = subjectChipWords(kind, snapshot.photos, words, pluralSpecies, settled); return (
                <option key={kind} value={kind} data-kind={kind} data-testid="v3-subject-chip">
                  {chip.count !== null ? `${chip.label} (${num(chip.count)})` : chip.label}
                </option>
              ); })}
            </select>
          </label>
        )}
        {(
          <button type="button" className="v3-button v3-select-button" aria-pressed={selecting} title={T.chTipSelect}
            onClick={() => (selecting ? clearSelection() : setSelecting(true))}>
            {selecting ? T.chSelectDone : T.chSelect}
          </button>
        )}
      </div>

      {search && (
        <p className="v3-search-note" role="status" data-testid="v3-search-note">
          <span>
            {search.ids.size === 0 ? T.chSearchNone
              : search.partial ? say('chSearchPartial', { words: search.partialTerms.join(', ') })
                : say('chSearchFound', { count: search.ids.size })}
          </span>
          <button type="button" className="v3-button v3-small v3-quiet" onClick={() => { setQuery(''); focusGrid(); }}>{T.chSearchClear}</button>
        </p>
      )}

      <div className="v3-groupbar" data-testid="v3-groupbar">
        <label className="v3-choose-filter">
          <span>{T.chGroupBy}</span>
          <select value={groupBy} data-testid="v3-group-by" title={T.chTipGroupBy} onChange={(event) => setGroupBy(event.currentTarget.value as GroupBy)}>
            {GROUP_BY_ALL.map(({ by, word }) => <option key={by} value={by} data-group-by={by}>{T[word]}</option>)}
          </select>
        </label>
        {groupBy === 'subjects' && (
          <p className="v3-muted v3-group-hint">
            {subjects.done < subjects.total ? say('chFindingSubjects', { done: subjects.done, total: subjects.total }) : kinds.length ? T.chBySubjectsHintPack : T.chBySubjectsHint}
          </p>
        )}
        {groupBy === 'subjects' && <PackConsentLine role="subjectLabels" />}
        {groupBy !== 'none' && currentGroup && (
          <div className="v3-group-actions" role="group" aria-label={groupLabel} data-testid="v3-group-actions">
            <strong className="v3-group-current" data-testid="v3-group-current">{groupLabel}</strong>
            {checked.size > 0 && <button type="button" className="v3-button v3-small" title={T.chTipSplitOff} onClick={splitOff}>{T.chSplitOff}</button>}
            {previousGroup && <button type="button" className="v3-button v3-small" title={T.chTipMerge} onClick={() => merge(previousGroup)}>{T.chMergePrevious}</button>}
            {nextGroup && <button type="button" className="v3-button v3-small" title={T.chTipMerge} onClick={() => merge(nextGroup)}>{T.chMergeNext}</button>}
          </div>
        )}
      </div>

      {checked.size > 0 && (
        <div className="v3-selection-bar" role="group" aria-label={T.chSelectionLabel} data-testid="v3-selection-bar">
          <strong aria-live="polite">{say('chSelected', { count: checked.size })}</strong>
          <button type="button" className="v3-button" title={T.chTipKeep} onClick={() => cull.group(() => { for (const id of checked) cull.setDecision(id, 'keep'); })}><Icon name="keep" /><span>{T.chKeep}</span></button>
          <button type="button" className="v3-button" title={T.chTipSetAside} onClick={() => cull.group(() => { for (const id of checked) cull.setDecision(id, 'reject'); })}><Icon name="reject" /><span>{T.chSetAside}</span></button>
          <button type="button" className="v3-button v3-quiet" title={T.chTipUndecided} onClick={() => cull.group(() => { for (const id of checked) cull.setDecision(id, null); })}><span>{T.chUndecided}</span></button>
          <button type="button" className="v3-button" title={T.chTipPick} onClick={() => { for (const id of checked) engine.setPicked(id, true); }}><Icon name="pick" /><span>{T.addToPicks}</span></button>
          <SelectionEdit ids={[...checked]} byId={byId} shown={selected}
            onRate={(stars) => cull.group(() => { for (const id of checked) cull.setRating(id, stars); })}
            onCopy={() => tell('info', T.msgEditCopied)}
            onPaste={(from) => {
              const result = applyEditsToPhotos(engine, from, [...checked], DEFAULT_EDIT_PARTS);
              tell(result.count ? 'done' : 'info', result.count ? say('bulkApplyDone', { count: result.count }) : T.bulkNothingChanged);
            }} />
          <BulkActions engine={engine} ids={[...checked]} shown={selected} byId={byId} ask={bulkAsk} />
          {combinePhotos && <CombineActions engine={engine} ids={[...checked]} photos={snapshot.photos} />}
          <button type="button" className="v3-button v3-quiet" title={T.chTipSelectClear} onClick={clearSelection}>{T.chSelectClear}</button>
        </div>
      )}

      {burstGroup && (
        <BurstBar engine={engine} photos={snapshot.photos} groupId={burstGroup} open={burstGroup === openBurst} selectedId={selectedId}
          onShow={() => expandBurst(burstGroup)} onFold={foldBurst}
          onSelect={(id) => { navigateTo(id); anchor.current = id; if (phone) setLarge(true); }} />
      )}

      {phone ? grid : <DockLayout panelId="choose" title={T.chPanelTitle} panel={panel} className="v3-choose-dock" empty={!selected}>{grid}</DockLayout>}

      <PickBar engine={engine} snapshot={snapshot} onEdit={onEdit} phone={phone} />
      {phone && <p className="v3-hint v3-phone-hint">{T.chPhoneHint}</p>}
    </div>
  );
}
