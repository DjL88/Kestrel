/**
 * The windowed Choose grid with groups: fixed square tiles, each group under a header line (its name, time and counts),
 * and only the rows in view (± 2) in the page, so 5,000 photos in many groups scroll smoothly. One keyboard stop (a
 * listbox of groups of options); the arrow keys are handled by the Choose screen. Replaces PhotoGrid for Choose.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { V3Photo } from '../contract';
import { firstVisibleIndex, revealTile, sectionLayout, sectionWindow, type SectionLayout } from './chooseLayout';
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
export const GROUP_HEADER = 34;
/** The tile caption: two lines (50 px, 40 px on a phone), and one more line when a shown photo has a subject name. */
export const NAME_LINE = 18;
/** Owner, 30 Nov: 4 to 6 columns at 1440 px, so each photo is big enough to judge. */
export const CHOOSE_MAX_COLUMNS = 6;

export function ChooseGrid({ sections, flat, selectedId, checked, selecting, compact, showHeaders, onSelect, onOpen, onMenu, focusRef, onLayout, onTopIndex, openBurst = null, onExpand }: {
  sections: readonly GridSection[];
  /** Every shown photo in screen order (the sections joined). */
  flat: readonly V3Photo[];
  selectedId: string | null;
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
  focusRef: RefObject<HTMLDivElement | null>;
  onLayout: (layout: SectionLayout, viewportHeight: number) => void;
  /** The first photo in view changed (the group bar follows it when nothing is selected). */
  onTopIndex?: (index: number) => void;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [scrollTop, setScrollTop] = useState(0);
  const frame = useRef(0);

  useLayoutEffect(() => {
    const element = focusRef.current;
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      setSize({ width: Math.max(0, element.clientWidth - padX), height: Math.max(0, element.clientHeight - padY) });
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
  useEffect(() => onLayout(layout, height), [layout, height, onLayout]);
  const sectionsById = useMemo(() => new Map(sections.map((section) => [section.id, section])), [sections]);
  const view = sectionWindow(layout, scrollTop, height);

  const selectedIndex = useMemo(
    () => selectedId ? flat.findIndex((photo) => photo.id === selectedId) : -1,
    [flat, selectedId],
  );
  useEffect(() => {
    const element = focusRef.current;
    if (!element || selectedIndex < 0) return;
    const next = revealTile(layout, selectedIndex, element.scrollTop, element.clientHeight || height);
    if (next !== null) element.scrollTop = next;
  }, [selectedIndex, layout, focusRef, height]);

  const top = firstVisibleIndex(layout, scrollTop);
  useEffect(() => { onTopIndex?.(top); }, [top, onTopIndex]);

  const groups: ReactNode[] = [];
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
            <span className="v3-group-name">{section.label}</span>
            <span className="v3-group-meta">{section.meta}</span>
          </div>
        )}
        {tiles}
      </div>,
    );
  }

  return (
    <div
      ref={focusRef}
      className="v3-grid"
      role="listbox"
      aria-label={T.gridLabel}
      aria-multiselectable={selecting || undefined}
      aria-activedescendant={activeVisible && selectedIndex >= 0 ? tileDomId(flat[selectedIndex].id) : undefined}
      tabIndex={0}
      data-testid="v3-grid"
      onScroll={(event) => {
        const value = event.currentTarget.scrollTop;
        cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(() => setScrollTop(value));
      }}
    >
      {flat.length === 0
        ? <p className="v3-empty">{T.emptyFilter}</p>
        : <div className="v3-grid-sizer" style={{ height: layout.totalHeight }}>{groups}</div>}
    </div>
  );
}
