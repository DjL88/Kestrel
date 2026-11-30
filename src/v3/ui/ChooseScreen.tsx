/**
 * Choose (package P4): one cull pass, as in the owner-approved wireframe.
 * - Header: the shoot's counts in words, and a thin measuring bar while photos are being read.
 * - Five chips (Best, Good, To look at, Your choice, All) with counts, "Stack bursts", and a ⋯ menu with Kept, Set aside,
 *   Picks and the sort.
 * - Group by: Parts of the day | Subjects | None. Each group can be renamed, split and merged (src/core/shootGroups.ts);
 *   names are kept in this browser. Subjects groups by what each photo shows when the subject labels pack ran
 *   ("Birds · 3 kinds", "Aircraft", a species when every sure one agrees), else by look-alike subjects (approximate);
 *   the pack's one-line consent shows there on first use.
 * - A Subjects chip row (only when something was found): press a kind to show only those photos.
 * - After measuring, one calm summary line: photos · best · held for you · best light (unknown items left out).
 * - The windowed grid (captions under each thumbnail, never on it), "This photo" in a docking panel on a computer, the
 *   large view (Space), the focus check at 100% (Z), a burst's top three side by side at 100% (B) and "Edit my best"
 *   with its −/+ stepper.
 * - On a phone: a three-column grid, a tap opens the photo full screen with the decisions under it, up/down or ▲ ▼ change
 *   photo, Select (or a long press) chooses several, and the primary sits in the thumb row above the tab bar.
 * Nothing here decides on its own: only the person's buttons and keys keep or set aside a photo.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { V3Engine, V3Photo, V3Snapshot } from '../contract';
import type { GroupBy, GroupEdit, ShootGroup } from '../../core/shootGroups';
import { mergeEdit, renameEdit, splitAtEdit, splitOffEdit } from '../../core/shootGroups';
import { BurstCompare } from './BurstCompare';
import { burstView, shootLine, type BurstView, type ShootLineItem } from './burstView';
import { ChooseGrid, type GridSection } from './ChooseGrid';
import {
  chooseGrouping, chooseSections, editsFromKeys, editsToKeys, groupName, groupStats, loadGroupBy, loadGroupEdits, saveGroupBy, saveGroupEdits,
} from './chooseGroups';
import { moveInSections, sectionOf, type SectionLayout } from './chooseLayout';
import { DockLayout } from './dock/DockLayout';
import { CHOOSE_CHIPS, CHOOSE_SORTS, MORE_FILTERS, filterCounts, visiblePhotos, type ChooseFilter, type ChooseSort } from './filters';
import { FocusCheck } from './FocusCheck';
import { zoomStep } from './gestures';
import { Icon } from './Icons';
import { chooseKeyAction } from './keys';
import { keyContext } from './keyContext';
import { LargeView } from './LargeView';
import { Loupe } from './Loupe';
import { PickBar } from './PickBar';
import { FIT, useZoom } from './PictureFrame';
import { useSay, useShellLayout } from './shellContext';
import { T, num, photoCount, say, type TextKey } from './text';
import { useMedia } from './useMedia';
import { useSubjectLooks } from './useSubjectLooks';
import { kindCounts, type SubjectKind } from '../../core/subjectKinds';
import { groupWords, kindWord, pluralSpecies } from './subjectWords';
import { PackConsentLine } from './PacksSection';
import { subjectOf } from './chooseGroups';
import './choose.css';

const CHIP_WORD: Record<ChooseFilter, TextKey> = {
  best: 'chFilterBest', good: 'chFilterGood', review: 'chFilterLook', yours: 'chFilterYours', all: 'chFilterAll',
  kept: 'chFilterKept', setAside: 'chFilterSetAside', picks: 'chFilterPicks',
};
const SORT_WORD: Record<ChooseSort, TextKey> = { shoot: 'chSortShoot', time: 'chSortTime', rating: 'chSortRating', best: 'chSortBest' };
const GROUP_BY: readonly { by: GroupBy; word: TextKey }[] = [
  { by: 'parts', word: 'chByParts' }, { by: 'subjects', word: 'chBySubjects' }, { by: 'none', word: 'chByNone' },
];

export { groupWords } from './subjectWords';
const clock = (() => {
  try { return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }); } catch { return null; }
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

export function ChooseScreen({ engine, snapshot, onEdit }: { engine: V3Engine; snapshot: V3Snapshot; onEdit: (id?: string) => void }) {
  const tell = useSay();
  const shellPhone = useShellLayout() === 'phone';
  const narrow = useMedia('(max-width: 760px)');
  const phone = shellPhone || narrow;

  const [filter, setFilter] = useState<ChooseFilter>('all');
  const [subjectKind, setSubjectKind] = useState<SubjectKind | null>(null);
  const [sort, setSort] = useState<ChooseSort>('shoot');
  const [stackBursts, setStackBursts] = useState(true);
  const [openBurst, setOpenBurst] = useState<string | null>(null);
  const [compare, setCompare] = useState<BurstView | null>(null);
  const [groupBy, setGroupByState] = useState<GroupBy>(loadGroupBy);
  // Kept by each photo's lasting key (file name, size, capture time), turned into this session's photo ids here.
  const [storedEdits, setStoredEdits] = useState<GroupEdit[]>(loadGroupEdits);
  const edits = useMemo(() => editsFromKeys(storedEdits, snapshot.photos), [storedEdits, snapshot.photos]);
  const photosNow = useRef(snapshot.photos);
  photosNow.current = snapshot.photos;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [large, setLarge] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
  const [moreOpen, setMoreOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [topIndex, setTopIndex] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<{ layout: SectionLayout | null; pageRows: number }>({ layout: null, pageRows: 3 });
  const anchor = useRef<string | null>(null);
  const [zoom, setZoom] = useZoom(large ? selectedId : null);

  const order = useMemo(() => new Map(snapshot.photos.map((photo, index) => [photo.id, index])), [snapshot.photos]);
  const orderOf = useCallback((photo: V3Photo) => order.get(photo.id) ?? 0, [order]);
  const byId = useMemo(() => new Map(snapshot.photos.map((photo) => [photo.id, photo])), [snapshot.photos]);
  const counts = useMemo(() => filterCounts(snapshot.photos), [snapshot.photos]);
  const kinds = useMemo(() => kindCounts(snapshot.photos.map((photo) => subjectOf(photo).kind)), [snapshot.photos]);
  const kindShown = subjectKind && kinds.some((k) => k.kind === subjectKind) ? subjectKind : null;
  const shown = useMemo(() => {
    const visible = visiblePhotos(snapshot.photos, filter, stackBursts, openBurst);
    return kindShown ? visible.filter((photo) => subjectOf(photo).kind === kindShown) : visible;
  }, [snapshot.photos, filter, stackBursts, openBurst, kindShown]);
  const subjects = useSubjectLooks(snapshot.photos, groupBy === 'subjects');
  const grouping = useMemo(() => chooseGrouping(snapshot.photos, groupBy, edits, subjects.looks), [snapshot.photos, groupBy, edits, subjects.looks]);
  const sections = useMemo(() => chooseSections(shown, grouping, sort, orderOf), [shown, grouping, sort, orderOf]);
  const flat = useMemo(() => sections.flatMap((section) => section.photos), [sections]);
  const words = useMemo(groupWords, []);
  const gridSections = useMemo<GridSection[]>(() => sections.map(({ group, photos }) => {
    const label = groupName(group, words, pluralSpecies);
    const stats = groupStats(group, byId);
    const meta = [timeRange(group), say('chGroupMeta', { count: stats.count, best: stats.best })].filter(Boolean).join(' · ');
    return { id: group.id, label, meta, approximate: group.approximate, photos, ariaLabel: say('chGroupLabel', { name: label, count: stats.count }) };
  }), [sections, words, byId]);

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

  // Close the ⋯ menu on a click elsewhere.
  useEffect(() => {
    if (!moreOpen) return undefined;
    const away = (event: PointerEvent) => { if (!moreRef.current?.contains(event.target as Node)) setMoreOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [moreOpen]);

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
  const onOpen = useCallback((id: string) => { setSelectedId(id); setLarge(true); }, []);
  const onLongPress = useCallback((id: string) => { setSelecting(true); toggleCheck(id); setSelectedId(id); }, [toggleCheck]);

  const stepPhoto = useCallback((by: 1 | -1) => {
    const next = Math.max(0, Math.min(flat.length - 1, (selectedIndex < 0 ? 0 : selectedIndex + by)));
    if (flat[next]) setSelectedId(flat[next].id);
  }, [flat, selectedIndex]);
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
  const closeCompare = useCallback((currentId: string | null) => {
    setCompare(null);
    if (currentId) { setSelectedId(currentId); anchor.current = currentId; }
    focusGrid();
  }, [focusGrid]);
  const openInEdit = useCallback(() => {
    if (!selected) return;
    if (!selected.picked) { tell('info', T.chAddToPicksFirst); return; }
    engine.setFocus(selected.id);
    onEdit(selected.id);
  }, [selected, engine, onEdit, tell]);

  /** A decision for the ticked photos when there are any, else the selected one. */
  const targets = useCallback(() => (checked.size > 0 ? [...checked] : selected ? [selected.id] : []), [checked, selected]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (renaming) return;
    const action = chooseKeyAction(event, keyContext(event.target));
    if (!action) return;
    if (focusOpen && action.type !== 'closeLarge' && action.type !== 'focusCheck' && action.type !== 'decision' && action.type !== 'rating') return;
    event.preventDefault();
    switch (action.type) {
      case 'decision': for (const id of targets()) engine.setDecision(id, action.value); break;
      case 'rating': for (const id of targets()) engine.setRating(id, action.value); break;
      case 'toggleLarge': if (large) closeLarge(); else if (selected) setLarge(true); break;
      case 'closeLarge':
        if (focusOpen) closeFocus();
        else if (large) closeLarge();
        else if (moreOpen) setMoreOpen(false);
        else if (checked.size || selecting) clearSelection();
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
          if (action.type === 'move') stepPhoto((action.dx || action.dy) > 0 ? 1 : -1);
          break;
        }
        const current = layoutRef.current;
        if (!current.layout) break;
        const next = moveInSections(current.layout, selectedIndex, action, current.pageRows);
        if (next >= 0 && flat[next]) { setSelectedId(flat[next].id); anchor.current = flat[next].id; }
      }
    }
  };

  // ---------------------------------------------------------------- group bar actions
  const splitHere = () => {
    if (!currentGroup || !selected) { tell('info', T.chMsgCannotSplit); return; }
    if (!addEdit(splitAtEdit(grouping, currentGroup.id, selected.id), T.chMsgSplit)) tell('info', T.chMsgCannotSplit);
  };
  const splitOff = () => {
    if (!currentGroup) return;
    if (addEdit(splitOffEdit(grouping, currentGroup.id, [...checked]), T.chMsgSplit)) clearSelection();
  };
  const merge = (other: ShootGroup | null) => { if (currentGroup && other) addEdit(mergeEdit(grouping, currentGroup.id, other.id), T.chMsgMerged); };

  const { total, measured, arriving, unreadable } = snapshot.counts;
  const heldForYou = counts.review;
  const measuringDone = total > 0 && arriving === 0 && !snapshot.importing;
  const summaryItems = useMemo(() => (measuringDone ? shootLine(snapshot.photos) : []), [measuringDone, snapshot.photos]);
  const summaryText = summaryItems.map(summaryWord).filter(Boolean).join(' · ');
  const groupLabel = currentGroup ? groupName(currentGroup, words, pluralSpecies) : '';

  const grid = (
    <div className="v3-choose-grid">
      <ChooseGrid sections={gridSections} flat={flat} selectedId={selectedId} checked={checked} selecting={selecting || checked.size > 0}
        compact={phone} showHeaders={groupBy !== 'none'} onSelect={onSelect} onOpen={onOpen} onLongPress={onLongPress}
        focusRef={gridRef} onLayout={onLayout} onTopIndex={setTopIndex} />
      {large && selected && (
        <LargeView engine={engine} photo={selected} index={selectedIndex} total={flat.length} zoom={zoom} onZoom={setZoom} onClose={closeLarge}
          onPrevious={() => stepPhoto(-1)} onNext={() => stepPhoto(1)} phone={phone} onBurst={toggleBurst} />
      )}
      {focusOpen && selected && <FocusCheck engine={engine} photo={selected} onClose={closeFocus} />}
      {compare && <BurstCompare engine={engine} photos={byId} view={compare} phone={phone} onClose={closeCompare} />}
    </div>
  );
  const panel = (
    <Loupe engine={engine} photo={selected} onOpenLarge={() => setLarge(true)} onFocusCheck={() => setFocusOpen(true)}
      onToggleBurst={toggleBurst} burstOpen={compare !== null} />
  );

  return (
    <div className={`v3-choose is-places${large ? ' is-large' : ''}${phone ? ' is-phone' : ''}`} onKeyDown={onKeyDown} data-testid="v3-choose">
      <div className="v3-choose-head">
        <h2 className="v3-count-heading">{photoCount(total)}</h2>
        <p className="v3-progress-line" data-testid="v3-choose-summary">
          {summaryText
            ? <span title={T.ssTip} aria-label={`${T.ssLabel}: ${summaryText}`} data-testid="v3-shoot-summary">{summaryText}</span>
            : say('chHeader', { count: total, best: counts.best, look: heldForYou })}
          <span className="v3-muted"> · {arriving > 0 || snapshot.importing ? say('measuring', { done: measured, total }) : say('allMeasured', { total: measured })}</span>
          {unreadable > 0 && <span className="v3-muted"> · {say('unreadableCount', { count: unreadable })}</span>}
        </p>
        {total > 0 && arriving > 0 && (
          <progress className="v3-progress" max={total} value={measured} aria-label={say('measuring', { done: measured, total })} />
        )}
      </div>

      <div className="v3-filters" role="group" aria-label={T.chFiltersLabel}>
        {CHOOSE_CHIPS.map((name) => (
          <button key={name} type="button" className="v3-filter" aria-pressed={filter === name} onClick={() => setFilter(name)}
            title={name === 'yours' ? T.chTipYours : undefined} data-filter={name}>
            <span>{T[CHIP_WORD[name]]}</span> <span className="v3-filter-count">{num(counts[name])}</span>
          </button>
        ))}
        {MORE_FILTERS.includes(filter) && (
          <button type="button" className="v3-filter" aria-pressed onClick={() => setFilter('all')} data-filter={filter}>
            <span>{T[CHIP_WORD[filter]]}</span> <span className="v3-filter-count">{num(counts[filter])}</span>
          </button>
        )}
        <label className="v3-check" title={T.chTipBursts}>
          <input type="checkbox" checked={stackBursts} onChange={(event) => { setStackBursts(event.currentTarget.checked); setOpenBurst(null); }} />
          <span>{T.chStackBursts}</span>
        </label>
        <div className="v3-more-wrap" ref={moreRef}>
          <button type="button" className="v3-button v3-more-button" aria-haspopup="true" aria-expanded={moreOpen} aria-label={T.chMoreLabel}
            title={T.chMoreLabel} onClick={() => setMoreOpen((open) => !open)} data-testid="v3-choose-more">
            <span aria-hidden="true">⋯</span>
          </button>
          {moreOpen && (
            <div className="v3-more-menu" role="group" aria-label={T.chMoreLabel} data-testid="v3-choose-more-menu">
              {MORE_FILTERS.map((name) => (
                <button key={name} type="button" className="v3-menu-item" aria-pressed={filter === name}
                  onClick={() => { setFilter(name); setMoreOpen(false); }}>
                  <span>{T[CHIP_WORD[name]]}</span><span className="v3-filter-count">{num(counts[name])}</span>
                </button>
              ))}
              <p className="v3-menu-heading">{T.chSortHeading}</p>
              {CHOOSE_SORTS.map((name) => (
                <button key={name} type="button" className="v3-menu-item" aria-pressed={sort === name}
                  onClick={() => { setSort(name); setMoreOpen(false); }}>
                  <span>{T[SORT_WORD[name]]}</span>{sort === name && <Icon name="tick" size={14} />}
                </button>
              ))}
            </div>
          )}
        </div>
        {phone && (
          <button type="button" className="v3-button v3-select-button" aria-pressed={selecting} title={T.chTipSelect}
            onClick={() => (selecting ? clearSelection() : setSelecting(true))}>
            {selecting ? T.chSelectDone : T.chSelect}
          </button>
        )}
      </div>

      {kinds.length > 0 && (
        <div className="v3-filters v3-subject-chips" role="group" aria-label={T.subjectChipsLabel} data-testid="v3-subject-chips">
          <span className="v3-segmented-label">{T.subjectChipsLabel}</span>
          {kinds.map(({ kind, count }) => (
            <button key={kind} type="button" className="v3-filter" aria-pressed={kindShown === kind} title={T.tipSubjectChip}
              onClick={() => setSubjectKind((now) => (now === kind ? null : kind))} data-kind={kind} data-testid="v3-subject-chip">
              <span>{kindWord(kind)}</span> <span className="v3-filter-count">{num(count)}</span>
            </button>
          ))}
        </div>
      )}

      <div className="v3-groupbar" data-testid="v3-groupbar">
        <div className="v3-segmented" role="group" aria-label={T.chGroupBy} title={T.chTipGroupBy}>
          <span className="v3-segmented-label">{T.chGroupBy}</span>
          {GROUP_BY.map(({ by, word }) => (
            <button key={by} type="button" className="v3-segment" aria-pressed={groupBy === by} onClick={() => setGroupBy(by)} data-group-by={by}>
              {groupBy === by && <Icon name="tick" size={14} />}<span>{T[word]}</span>
            </button>
          ))}
        </div>
        {groupBy === 'subjects' && (
          <p className="v3-muted v3-group-hint">
            {subjects.done < subjects.total ? say('chFindingSubjects', { done: subjects.done, total: subjects.total }) : kinds.length ? T.chBySubjectsHintPack : T.chBySubjectsHint}
          </p>
        )}
        {groupBy === 'subjects' && <PackConsentLine role="subjectLabels" />}
        {groupBy !== 'none' && currentGroup && (
          <div className="v3-group-actions" role="group" aria-label={groupLabel} data-testid="v3-group-actions">
            {renaming === currentGroup.id ? (
              <form className="v3-rename" onSubmit={(event) => {
                event.preventDefault();
                const value = new FormData(event.currentTarget).get('name');
                const name = typeof value === 'string' ? value.trim() : '';
                if (name) addEdit(renameEdit(grouping, currentGroup.id, name), say('chMsgRenamed', { name }));
                setRenaming(null);
                focusGrid();
              }}>
                <input name="name" className="v3-rename-input" defaultValue={currentGroup.name ?? ''} placeholder={groupLabel}
                  aria-label={T.chRenameLabel} maxLength={60} autoFocus
                  onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setRenaming(null); focusGrid(); } }} />
                <button type="submit" className="v3-button">{T.chSave}</button>
                <button type="button" className="v3-button v3-quiet" onClick={() => { setRenaming(null); focusGrid(); }}>{T.chCancel}</button>
              </form>
            ) : (
              <>
                <strong className="v3-group-current" data-testid="v3-group-current">{groupLabel}</strong>
                <button type="button" className="v3-button v3-small" title={T.chTipRename} onClick={() => setRenaming(currentGroup.id)}>{T.chRename}</button>
                {checked.size > 0
                  ? <button type="button" className="v3-button v3-small" title={T.chTipSplitOff} onClick={splitOff}>{T.chSplitOff}</button>
                  : <button type="button" className="v3-button v3-small" title={T.chTipSplit} onClick={splitHere}>{T.chSplitHere}</button>}
                {previousGroup && <button type="button" className="v3-button v3-small" title={T.chTipMerge} onClick={() => merge(previousGroup)}>{T.chMergePrevious}</button>}
                {nextGroup && <button type="button" className="v3-button v3-small" title={T.chTipMerge} onClick={() => merge(nextGroup)}>{T.chMergeNext}</button>}
              </>
            )}
          </div>
        )}
      </div>

      {checked.size > 0 && (
        <div className="v3-selection-bar" role="group" aria-label={T.chSelectionLabel} data-testid="v3-selection-bar">
          <strong aria-live="polite">{say('chSelected', { count: checked.size })}</strong>
          <button type="button" className="v3-button" onClick={() => { for (const id of checked) engine.setDecision(id, 'keep'); }}><Icon name="keep" /><span>{T.chKeep}</span></button>
          <button type="button" className="v3-button" onClick={() => { for (const id of checked) engine.setDecision(id, 'reject'); }}><Icon name="reject" /><span>{T.chSetAside}</span></button>
          <button type="button" className="v3-button v3-quiet" onClick={() => { for (const id of checked) engine.setDecision(id, null); }}><span>{T.chUndecided}</span></button>
          <button type="button" className="v3-button" onClick={() => { for (const id of checked) engine.setPicked(id, true); }}><Icon name="pick" /><span>{T.addToPicks}</span></button>
          <button type="button" className="v3-button v3-quiet" onClick={clearSelection}>{T.chSelectClear}</button>
        </div>
      )}

      {phone ? grid : <DockLayout panelId="choose" title={T.chPanelTitle} panel={panel} className="v3-choose-dock">{grid}</DockLayout>}

      <PickBar engine={engine} snapshot={snapshot} onEdit={onEdit} phone={phone} />
      {phone && <p className="v3-hint v3-phone-hint">{T.chPhoneHint}</p>}
    </div>
  );
}
