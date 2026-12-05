/**
 * The windowed Choose grid with groups: fixed square tiles, each group under a header line (its name, time and counts),
 * and only the rows in view (± 2) in the page, so 5,000 photos in many groups scroll smoothly. One keyboard stop (a
 * listbox of groups of options); the arrow keys are handled by the Choose screen. Replaces PhotoGrid for Choose.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { V3Photo } from '../contract';
import { peekView, pokeView } from './share/shareView';
import { firstVisibleIndex, revealTile, sectionLayout, sectionWindow, tileAt, type SectionLayout } from './chooseLayout';
import { gridGeometry } from './gridWindow';
import { T } from './text';
import { useSpeciesNames } from './subjectWords';
import { Tile, tileDomId, tileSubject } from './Tile';

export interface GridSection {
  id: string;
  label: string;
  /** What a screen reader hears for the group: its name and size. */
  ariaLabel: string;
  /** Words under the name: time and counts. */
  meta: string;
  approximate: boolean;
  photos: readonly V3Photo[];
}

/** Header line height per group, px (0 when there is one group and nothing to say). */
export const GROUP_HEADER = 50;
/** The tile caption: two lines (50 px, 40 px on a phone), and one more line when a shown photo has a subject name. */
export const NAME_LINE = 18;
/** Owner, 30 Nov: 4 to 6 columns at 1440 px, so each photo is big enough to judge. */
export const CHOOSE_MAX_COLUMNS = 6;

export function ChooseGrid({ sections, flat, selectedId, reveal, checked, selecting, compact, showHeaders, onSelect, onOpen, onMenu, focusRef, onLayout, onTopIndex, openBurst = null, onExpand, onRenameGroup, splitGroupId, onSplitGroup }: {
  sections: readonly GridSection[];
  /** Every shown photo in screen order (the sections joined). */
  flat: readonly V3Photo[];
  selectedId: string | null;
  /** One request per deliberate navigation, even when its target is already selected. */
  reveal: { id: string } | null;
  checked: ReadonlySet<string>;
  selecting: boolean;
  compact: boolean;
  showHeaders: boolean;
  onSelect: (id: string, how: { range: boolean; toggle: boolean }) => void;
  onOpen: (id: string) => void;
  onMenu: (id: string, at: { x: number; y: number }) => void;
  /** The burst shown in place (every frame in the grid, each tile says its rank). */
  openBurst?: string | null;
  /** The ×N badge on a folded burst's tile shows every frame in place. */
  onExpand?: (id: string) => void;
  onRenameGroup: (id: string) => void;
  splitGroupId: string | null;
  onSplitGroup: (id: string) => void;
  focusRef: RefObject<HTMLDivElement | null>;
  onLayout: (layout: SectionLayout, viewportHeight: number) => void;
  /** The first photo in view changed (the group bar follows it when nothing is selected). */
  onTopIndex?: (index: number) => void;
}) {
  const [size, setSize] = useState({ width: 0, height: 0, left: 0, top: 0, viewportHeight: 0 });
  const [scrollTop, setScrollTop] = useState(0);
  const frame = useRef(0);
  const lastScroll = useRef(0);
  const previous = useRef<{ layout: SectionLayout; flat: readonly V3Photo[]; height: number } | null>(null);
  const appliedReveal = useRef<typeof reveal>(null);
  const restored = useRef(false);

  useLayoutEffect(() => {
    const element = focusRef.current;
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      setSize({
        width: Math.max(0, element.clientWidth - padX), height: Math.max(0, element.clientHeight - padY),
        left: element.clientLeft + (parseFloat(style.paddingLeft) || 0),
        top: element.clientTop + (parseFloat(style.paddingTop) || 0),
        viewportHeight: element.clientTop + element.clientHeight,
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [focusRef]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const width = size.width || 960;
  const height = size.height || 800;
  // A named subject has its own line on the tile, so every row is one line taller once any shown photo is named.
  const speciesNames = useSpeciesNames(false);
  const named = useMemo(() => flat.some((photo) => tileSubject(photo, speciesNames) !== null), [flat, speciesNames]);
  const captionHeight = (compact ? 40 : 50) + (named ? NAME_LINE : 0);
  const geometry = useMemo(() => gridGeometry({ width, count: flat.length, captionHeight, maxColumns: CHOOSE_MAX_COLUMNS }), [width, flat.length, captionHeight]);
  const header = showHeaders ? GROUP_HEADER : 0;
  const layout = useMemo(() => sectionLayout(sections.map((s) => ({ id: s.id, count: s.photos.length })), geometry, header), [sections, geometry, header]);
  useLayoutEffect(() => onLayout(layout, height), [layout, height, onLayout]);
  const sectionsById = useMemo(() => new Map(sections.map((section) => [section.id, section])), [sections]);
  const view = sectionWindow(layout, scrollTop, height);

  const selectedIndex = useMemo(
    () => selectedId ? flat.findIndex((photo) => photo.id === selectedId) : -1,
    [flat, selectedId],
  );
  useLayoutEffect(() => {
    const element = focusRef.current;
    if (!element) return;
    const old = previous.current;
    previous.current = { layout, flat, height };
    let next: number | null = null;
    // Coming back to Choose (owner, 5 Dec 2026): the row that was at the top is put back, kept for this window by photo.
    const kept = !restored.current && flat.length > 0 ? peekView<{ id: string; offset: number }>('choose.scroll') : undefined;
    if (flat.length > 0) restored.current = true;
    const keptAt = kept ? tileAt(layout, flat.findIndex((photo) => photo.id === kept.id)) : null;
    if (kept && keptAt) {
      appliedReveal.current = reveal;
      next = Math.max(0, keptAt.top + kept.offset);
    } else if (reveal && reveal !== appliedReveal.current) {
      appliedReveal.current = reveal;
      const index = flat.findIndex((photo) => photo.id === reveal.id);
      next = revealTile(layout, index, element.scrollTop, element.clientHeight || height);
    } else if (old && old.layout !== layout && lastScroll.current > 0) {
      // Keep the row the person was looking at, not the selected photo (which may be far away).
      // If filtering removed that photo, try another one from the old viewport before falling back to its scroll position.
      const from = firstVisibleIndex(old.layout, lastScroll.current);
      const visible = sectionWindow(old.layout, lastScroll.current, old.height, 0);
      const end = visible.at(-1)?.endIndex ?? from + 1;
      const start = Math.max(0, from);
      let oldIndex = start;
      let index = flat.findIndex((photo) => photo.id === old.flat[oldIndex]?.id);
      if (index < 0 && end > start + 1) {
        const indices = new Map(flat.map((photo, at) => [photo.id, at]));
        for (oldIndex = start + 1; oldIndex < end; oldIndex += 1) {
          index = indices.get(old.flat[oldIndex]?.id) ?? -1;
          if (index >= 0) break;
        }
      }
      const before = tileAt(old.layout, oldIndex), after = tileAt(layout, index);
      if (before && after) {
        const offset = lastScroll.current - before.top;
        next = after.top + Math.min(offset, geometry.rowHeight - geometry.gap - 1);
      }
    }
    if (next !== null && Math.abs(next - element.scrollTop) >= 1) element.scrollTop = next;
    // Geometry can clamp the DOM scroll position; read it back before windowing or a pending scroll frame writes stale data.
    cancelAnimationFrame(frame.current);
    lastScroll.current = element.scrollTop;
    setScrollTop(lastScroll.current);
  }, [layout, flat, reveal, focusRef, height, geometry.rowHeight, geometry.gap]);

  const top = firstVisibleIndex(layout, scrollTop);
  // The row at the top is written down as the grid is scrolled (not while a kept scroll is still being put back).
  useEffect(() => {
    if (!restored.current || scrollTop !== lastScroll.current) return;
    const photo = flat[top], at = tileAt(layout, top);
    if (photo && at) pokeView('choose.scroll', { id: photo.id, offset: scrollTop - at.top });
  }, [scrollTop, top, flat, layout]);
  useEffect(() => { onTopIndex?.(top); }, [top, onTopIndex]);

  const groups: ReactNode[] = [];
  const headers: ReactNode[] = [];
  let activeVisible = false;
  for (const part of view) {
    const section = sectionsById.get(part.section.id);
    if (!section) continue;
    const tiles: ReactNode[] = [];
    for (let index = part.startIndex; index < part.endIndex; index += 1) {
      const photo = flat[index];
      if (!photo) continue;
      if (index === selectedIndex) activeVisible = true;
      const local = index - part.section.start;
      const row = Math.floor(local / geometry.columns), col = local % geometry.columns;
      tiles.push(
        <Tile key={photo.id} photo={photo} top={header + row * geometry.rowHeight} left={col * (geometry.tileWidth + geometry.gap)}
          width={geometry.tileWidth} height={geometry.rowHeight - geometry.gap} selected={photo.id === selectedId}
          checked={checked.has(photo.id)} selecting={selecting} compact={compact}
          onSelect={onSelect} onOpen={onOpen} onMenu={onMenu} burstOpen={photo.groupSize > 1 && photo.groupId === openBurst} onExpand={onExpand} nameLine={named} />,
      );
    }
    groups.push(
      <div key={section.id} role="group" aria-label={section.ariaLabel} className="v3-grid-group" data-testid="v3-grid-group"
        style={{ top: part.section.top, height: part.section.bottom - part.section.top }}>
        {header > 0 && (
          <div className="v3-group-head" aria-hidden="true" style={{ height: header }}>
            <span className="v3-group-name" title={section.label}>{section.label}</span>
            <span className="v3-group-meta" title={section.meta}>{section.meta}</span>
          </div>
        )}
        {tiles}
      </div>,
    );
    if (header > 0 && size.viewportHeight > 0) {
      const y = size.top + part.section.top - scrollTop;
      if (y + header > 0 && y < size.viewportHeight) {
        const tabIndex = y >= 0 && y + header <= size.viewportHeight ? 0 : -1;
        // The controls are aligned with their group but are not children of the listbox.
        headers.push(
          <div key={section.id} className="v3-group-controls" role="group" aria-label={section.ariaLabel}
            data-testid="v3-grid-group-header" data-group-id={section.id}
            style={{ top: y, left: size.left, width: size.width, height: header }}>
            <button type="button" className="v3-button v3-small" tabIndex={tabIndex} title={T.chTipRename}
              onClick={() => onRenameGroup(section.id)}>{T.chRename}</button>
            <button type="button" className="v3-button v3-small" tabIndex={tabIndex}
              title={splitGroupId === section.id ? T.chTipSplit : T.chMsgCannotSplit} disabled={splitGroupId !== section.id}
              onClick={() => onSplitGroup(section.id)}>{T.chSplitHere}</button>
          </div>,
        );
      }
    }
  }

  return (
    <>
      <div
        ref={focusRef}
        className="v3-grid"
        style={{ overflowAnchor: 'none' }}
        role="listbox"
        aria-label={T.gridLabel}
        aria-multiselectable={selecting || undefined}
        aria-activedescendant={activeVisible && selectedIndex >= 0 ? tileDomId(flat[selectedIndex].id) : undefined}
        tabIndex={0}
        data-testid="v3-grid"
        onScroll={(event) => {
          lastScroll.current = event.currentTarget.scrollTop;
          cancelAnimationFrame(frame.current);
          frame.current = requestAnimationFrame(() => setScrollTop(lastScroll.current));
        }}
      >
        {flat.length === 0
          ? <p className="v3-empty">{T.emptyFilter}</p>
          : <div className="v3-grid-sizer" style={{ height: layout.totalHeight }}>{groups}</div>}
      </div>
      {headers.length > 0 && <div className="v3-group-headers" style={{ height: size.viewportHeight }}>{headers}</div>}
    </>
  );
}
