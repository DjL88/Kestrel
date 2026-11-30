/**
 * Screen 2, Choose: counts and measuring progress, filters, the windowed grid, the selected photo with its measures,
 * and "Pick my best". Keys: P keep, X reject, U unflag, 0-5 stars, arrows move, Space opens large, B opens a burst,
 * + and - zoom the large view. On a phone, tapping a photo opens it large (with the decisions under it), and a swipe
 * moves to the next one.
 */
import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { V3Engine, V3Snapshot } from '../contract';
import { CHOOSE_FILTERS, filterCounts, visiblePhotos, type ChooseFilter } from './filters';
import type { GridGeometry } from './gridWindow';
import { chooseKeyAction, moveSelection, type ChooseAction } from './keys';
import { LargeView } from './LargeView';
import { FIT, useZoom } from './PictureFrame';
import { zoomStep } from './gestures';
import { useMedia } from './useMedia';
import { Loupe } from './Loupe';
import { PhotoGrid } from './PhotoGrid';
import { PickBar } from './PickBar';
import { T, num, photoCount, say } from './text';
import { keyContext } from './keyContext';

const FILTER_LABEL: Record<ChooseFilter, 'filterAll' | 'filterBest' | 'filterGood' | 'filterReview' | 'filterKept' | 'filterRejected' | 'filterPicks'> = {
  all: 'filterAll', best: 'filterBest', good: 'filterGood', review: 'filterReview', kept: 'filterKept', rejected: 'filterRejected', picks: 'filterPicks',
};

export function ChooseScreen({ engine, snapshot, onEdit }: { engine: V3Engine; snapshot: V3Snapshot; onEdit: () => void }) {
  const [filter, setFilter] = useState<ChooseFilter>('all');
  const [stackBursts, setStackBursts] = useState(true);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [large, setLarge] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const layout = useRef({ columns: 3, pageRows: 3 });
  const phone = useMedia('(max-width: 760px)');
  const [zoom, setZoom] = useZoom(large ? selectedId : null);

  const photos = useMemo(() => visiblePhotos(snapshot.photos, filter, stackBursts, openGroup), [snapshot.photos, filter, stackBursts, openGroup]);
  const counts = useMemo(() => filterCounts(snapshot.photos), [snapshot.photos]);
  const selected = useMemo(() => snapshot.photos.find((photo) => photo.id === selectedId) ?? null, [snapshot.photos, selectedId]);
  const selectedIndex = selected ? photos.findIndex((photo) => photo.id === selected.id) : -1;

  const onGeometry = useCallback((geometry: GridGeometry, viewportHeight: number) => {
    layout.current = { columns: geometry.columns, pageRows: Math.max(1, Math.floor(viewportHeight / geometry.rowHeight)) };
  }, []);
  const select = useCallback((id: string) => {
    setSelectedId(id);
    // A phone has no room beside the grid, so a tap opens the photo large with its decisions.
    if (phone) setLarge(true);
    else gridRef.current?.focus({ preventScroll: true });
  }, [phone]);
  const open = useCallback((id: string) => { setSelectedId(id); setLarge(true); }, []);
  const closeLarge = useCallback(() => {
    setLarge(false);
    requestAnimationFrame(() => gridRef.current?.focus({ preventScroll: true }));
  }, []);
  const step = useCallback((action: ChooseAction) => {
    const next = moveSelection(selectedIndex, action, layout.current.columns, photos.length, layout.current.pageRows);
    if (next >= 0) setSelectedId(photos[next].id);
  }, [selectedIndex, photos]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const action = chooseKeyAction(event, keyContext(event.target));
    if (!action) return;
    // In the large view, left and right move between photos; up and down do nothing.
    if (large && action.type === 'move' && action.dy !== 0) return;
    event.preventDefault();
    switch (action.type) {
      case 'decision': if (selected) engine.setDecision(selected.id, action.value); break;
      case 'rating': if (selected) engine.setRating(selected.id, action.value); break;
      case 'toggleLarge': if (large) closeLarge(); else if (selected) setLarge(true); break;
      case 'closeLarge': if (large) closeLarge(); break;
      case 'zoom':
        if (large) setZoom((current) => { const scale = zoomStep(current.scale, action.direction); return scale <= 1 ? FIT : { scale, pan: current.pan }; });
        break;
      case 'toggleBurst':
        if (selected && selected.groupSize > 1) setOpenGroup((group) => (group === selected.groupId ? null : selected.groupId));
        break;
      default: step(action);
    }
  };

  const { total, measured, arriving, unreadable } = snapshot.counts;
  return (
    <div className={`v3-choose${large ? ' is-large' : ''}`} onKeyDown={onKeyDown}>
      <div className="v3-choose-head">
        <h2 className="v3-count-heading">{photoCount(total)}</h2>
        <p className="v3-progress-line">
          {arriving > 0 || snapshot.importing ? say('measuring', { done: measured, total }) : say('allMeasured', { total: measured })}
          {unreadable > 0 && <span className="v3-muted"> · {say('unreadableCount', { count: unreadable })}</span>}
        </p>
        {total > 0 && arriving > 0 && (
          <progress className="v3-progress" max={total} value={measured} aria-label={say('measuring', { done: measured, total })} />
        )}
      </div>

      <div className="v3-filters" role="group" aria-label={T.filtersLabel}>
        {CHOOSE_FILTERS.map((name) => (
          <button key={name} type="button" className="v3-filter" aria-pressed={filter === name} onClick={() => setFilter(name)}>
            <span>{T[FILTER_LABEL[name]]}</span> <span className="v3-filter-count">{num(counts[name])}</span>
          </button>
        ))}
        <label className="v3-check">
          <input type="checkbox" checked={stackBursts} onChange={(event) => { setStackBursts(event.currentTarget.checked); setOpenGroup(null); }} />
          <span>{T.groupBursts}</span>
        </label>
        {selected && selected.groupSize > 1 && stackBursts && (
          <button type="button" className="v3-button v3-quiet v3-small" aria-keyshortcuts="B"
            onClick={() => setOpenGroup((group) => (group === selected.groupId ? null : selected.groupId))}>
            {openGroup === selected.groupId ? T.hideBurst : T.showBurst} <kbd>B</kbd>
          </button>
        )}
      </div>

      <div className="v3-choose-grid">
        <PhotoGrid photos={photos} selectedId={selectedId} onSelect={select} onOpen={open} focusRef={gridRef} onGeometry={onGeometry} />
        {large && selected && (
          <LargeView engine={engine} photo={selected} index={selectedIndex} total={photos.length} zoom={zoom} onZoom={setZoom} onClose={closeLarge}
            onPrevious={() => step({ type: 'move', dx: -1, dy: 0 })} onNext={() => step({ type: 'move', dx: 1, dy: 0 })} />
        )}
      </div>

      <Loupe engine={engine} photo={selected} large={large} onOpenLarge={() => setLarge(true)}
        onPrevious={() => step({ type: 'move', dx: -1, dy: 0 })} onNext={() => step({ type: 'move', dx: 1, dy: 0 })} />

      <PickBar engine={engine} snapshot={snapshot} onEdit={onEdit} />
    </div>
  );
}
