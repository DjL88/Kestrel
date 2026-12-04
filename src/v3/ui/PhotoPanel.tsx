/**
 * The Edit panel: five fixed tabs at the top, the tool in between, and the histogram fixed at the foot (always shown on a
 * computer and tablet; on a phone a slim strip switched on under More). The tabs: Auto | Adjust | Masks | Frame | Tools, that
 * never reorder or rename. A tab holding changes on this photo shows a dot, and "Changed" for screen readers, in space it
 * always keeps (so no tab ever changes width). Auto is open at rest.
 * Alt+1…5 opens a tab; the arrow keys move along the tab row.
 *
 * On a computer it sits in the dock (DockLayout: right, left, floating or collapsed). On a phone it is the one sheet
 * above the tab bar, with the tabs in its own header (never a second tool bar) and three heights: peek (one line),
 * half (the photo keeps at least 45% of the screen) and full. The sheet moves only from its grip or header.
 */
import { capturePointer } from './input/capture';
import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { AUTO_MASK_IDS } from '../../core/autoParts';
import type { V3Photo } from '../contract';
import { AutoTab, type AutoTabProps } from './AutoTab';
import { handChanges, offParts } from './autoLines';
import type { Rgba } from './checksInput';
import { EDIT_TAB_BODIES, type EditTabSlotProps, type PhotoPen } from './editTabSlots';
import { Histogram } from './Histogram';
import { EDIT_TABS, type EditTab } from './photoKeys';
import { useShellLayout } from './shellContext';
import { T, say, type TextKey } from './text';

export type SheetHeight = 'peek' | 'half' | 'full';
export const SHEET_HEIGHTS: readonly SheetHeight[] = ['peek', 'half', 'full'];

const TAB_WORDS: Record<EditTab, TextKey> = { auto: 'tabAuto', adjust: 'tabAdjust', masks: 'tabMasks', frame: 'tabFrame', more: 'tabTools' };
const AUTO_MASKS = new Set(AUTO_MASK_IDS);
/** Recipe fields set from More's tools (Tone curve, Colour mixer, Colour grading, Effects, Spot heal), not Adjust. */
const MORE_FIELDS = new Set(['curve', 'mixer', 'heal', 'grade', 'dehaze', 'vignette', 'grain', 'glow', 'zoomBurst']);

/** Which tabs hold changes on this photo (shown as a dot and the word "Changed"). */
export function changedTabs(photo: V3Photo): Set<EditTab> {
  const out = new Set<EditTab>();
  const { edit } = photo;
  const auto = edit.auto;
  const off = offParts(edit.autoParts);
  const strength = Number.isFinite(edit.strength) ? edit.strength : 1;
  if (auto && (off.length > 0 || Math.abs(strength - 1) > 0.004)) out.add('auto');
  if (auto) {
    const hand = handChanges(edit.recipe, auto.recipe, strength, off) as Record<string, unknown>;
    if (Object.keys(hand).some((key) => key !== 'masks' && key !== 'framing' && !MORE_FIELDS.has(key))) out.add('adjust');
    if (Object.keys(hand).some((key) => MORE_FIELDS.has(key))) out.add('more');
  }
  if ((edit.recipe?.masks ?? []).some((mask) => !AUTO_MASKS.has(mask.id))) out.add('masks');
  if (edit.framing) out.add('frame');
  return out;
}

export interface PhotoPanelProps extends Omit<AutoTabProps, 'photo'> {
  photo: V3Photo;
  tab: EditTab;
  onTab: (tab: EditTab) => void;
  histogram: Rgba | null;
  histogramOpen: boolean;
  onHistogram: () => void;
  onCommit: () => void;
  setPen: (pen: PhotoPen | null) => void;
  /** Phone: the sheet's height, else null (docked on a computer). */
  sheet: SheetHeight | null;
  onSheet?: (height: SheetHeight) => void;
}

/**
 * The sheet tells the shell how tall it is (--v3-esheet-h), so messages sit just above it and never over its tabs
 * (seen on a phone and an upright tablet: "photos read" hid Auto, Adjust and Masks until it went).
 */
function useSheetHeight() {
  const stop = useRef<(() => void) | null>(null);
  return useCallback((el: HTMLDivElement | null) => {
    stop.current?.();
    stop.current = null;
    const shell = el?.closest<HTMLElement>('.v3-shell');
    if (!el || !shell || typeof ResizeObserver !== 'function') return;
    const seen = new ResizeObserver(() => shell.style.setProperty('--v3-esheet-h', `${Math.ceil(el.getBoundingClientRect().height)}px`));
    seen.observe(el);
    stop.current = () => { seen.disconnect(); shell.style.removeProperty('--v3-esheet-h'); };
  }, []);
}

export function PhotoPanel(props: PhotoPanelProps) {
  const { photo, tab, onTab, sheet } = props;
  const changed = changedTabs(photo);
  const tabsRef = useRef<HTMLDivElement>(null);
  const sheetBox = useSheetHeight();
  const layout = useShellLayout();
  const [maskActionsHost, setMaskActionsHost] = useState<HTMLDivElement | null>(null);
  const pinMaskActions = !!sheet && sheet !== 'peek' && tab === 'masks';
  const onTabKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = EDIT_TABS.indexOf(tab);
    const next = event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowLeft' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? EDIT_TABS.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const target = EDIT_TABS[(next + EDIT_TABS.length) % EDIT_TABS.length];
    onTab(target);
    tabsRef.current?.querySelector<HTMLButtonElement>(`[data-tab="${target}"]`)?.focus();
  };
  const tabs = (
    <div className="v3-edit-tabs" role="tablist" aria-label={T.editTools} ref={tabsRef} onKeyDown={onTabKeys}>
      {EDIT_TABS.map((id, index) => (
        <button key={id} type="button" role="tab" id={`v3-tab-${id}`} aria-selected={tab === id} aria-controls="v3-tab-body"
          tabIndex={tab === id ? 0 : -1} data-tab={id} aria-keyshortcuts={`Alt+${index + 1}`}
          onClick={() => { onTab(id); if (sheet === 'peek') props.onSheet?.('half'); }}>
          <span>{T[TAB_WORDS[id]]}</span>
          {/* "Changed" is a small dot beside the word, with the word for screen readers: its space is always kept, so the
              tab never changes width and nothing beside it moves (owner, 30 Nov). The dot is a shape, not a colour. */}
          <span className="v3-tab-changed" data-on={changed.has(id) ? 'true' : 'false'} data-testid={`v3-tab-changed-${id}`}>
            <span aria-hidden="true" className="v3-dot" />
            {changed.has(id) && <span className="v3-sr-only">{T.tabChanged}</span>}
          </span>
        </button>
      ))}
    </div>
  );

  const slot: EditTabSlotProps = {
    engine: props.engine, id: photo.id, photo, recipe: photo.edit.recipe, onDraft: props.onDraft, onCommit: props.onCommit, setPen: props.setPen,
    actionsHost: pinMaskActions ? maskActionsHost : null,
  };
  const Body = tab === 'auto' ? null : EDIT_TAB_BODIES[tab];
  const body = (
    <div id="v3-tab-body" role="tabpanel" aria-labelledby={`v3-tab-${tab}`} className="v3-tab-body" data-testid="v3-tab-body">
      {Body ? <Body key={photo.id} {...slot} /> : <AutoTab {...props} />}
    </div>
  );

  if (sheet) {
    const auto = photo.edit.auto;
    const strength = Math.round((Number.isFinite(photo.edit.strength) ? photo.edit.strength : 1) * 100);
    const count = (photo.edit.autoParts ?? []).filter((part) => part.on).length;
    return (
      <div className="v3-photo-panel is-sheet" data-sheet={sheet} data-testid="v3-edit-sheet" ref={sheetBox}>
        <div className="v3-esheet-head">{tabs}<SheetGrip height={sheet} onHeight={(height) => props.onSheet?.(height)} /></div>
        {sheet === 'peek'
          ? <p className="v3-esheet-peek" data-testid="v3-sheet-peek">{auto ? say('sheetPeek', { tab: T[TAB_WORDS[tab]], count, strength }) : T.autoNotYet}</p>
          : <div className="v3-esheet-content">
            <div className="v3-esheet-body">
              {/* Phone: the histogram is behind More (owner's vision board, 1 Dec): a switch there, off at first and kept. */}
              {layout === 'phone' && tab === 'more' && (
                <label className="v3-switch-row v3-histogram-switch">
                  <input type="checkbox" role="switch" checked={props.histogramOpen} onChange={props.onHistogram} aria-keyshortcuts="H" data-testid="v3-histogram-switch" />
                  <span className="v3-switch-text"><span>{T.histogramShow}</span></span>
                </label>
              )}
              {body}
            </div>
            {pinMaskActions && <div className="v3-esheet-mask-actions" ref={setMaskActionsHost} />}
          </div>}
        {/* A slim strip at the sheet's foot: always on an upright tablet, on a phone when switched on under More. */}
        {sheet !== 'peek' && (layout !== 'phone' || props.histogramOpen) && (
          <Histogram rgba={props.histogram} open onToggle={props.onHistogram} slim />
        )}
      </div>
    );
  }
  return (
    <div className="v3-photo-panel is-docked" data-testid="v3-photo-panel">
      {/* Tabs fixed at the top, the tool scrolling between, the histogram fixed at the foot and always shown (owner's
          vision board, 1 Dec): only the tool body scrolls between them. */}
      {tabs}
      {body}
      <Histogram rgba={props.histogram} open onToggle={props.onHistogram} fixed />
    </div>
  );
}

/** The sheet's grip: tap or Enter for the next height, drag up or down to choose one, arrows step it. */
function SheetGrip({ height, onHeight }: { height: SheetHeight; onHeight: (height: SheetHeight) => void }) {
  const start = useRef<{ y: number; at: number } | null>(null);
  const at = SHEET_HEIGHTS.indexOf(height);
  const step = (delta: number) => onHeight(SHEET_HEIGHTS[Math.max(0, Math.min(SHEET_HEIGHTS.length - 1, at + delta))]);
  return (
    <>
    <span id="v3-sheet-grip-height" className="v3-sr-only">{height}</span>
    <button type="button" className="v3-esheet-grip" aria-label={T.sheetGrip} aria-describedby="v3-sheet-grip-height" data-testid="v3-sheet-grip"
      onClick={() => { if (!start.current) onHeight(SHEET_HEIGHTS[(at + 1) % SHEET_HEIGHTS.length]); }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp') { event.preventDefault(); step(1); } else if (event.key === 'ArrowDown') { event.preventDefault(); step(-1); }
      }}
      onPointerDown={(event: ReactPointerEvent<HTMLButtonElement>) => { start.current = { y: event.clientY, at }; capturePointer(event.currentTarget, event.pointerId); }}
      onPointerUp={(event) => {
        const from = start.current;
        if (!from) return;
        const dy = event.clientY - from.y;
        if (Math.abs(dy) > 24) {
          onHeight(SHEET_HEIGHTS[Math.max(0, Math.min(SHEET_HEIGHTS.length - 1, from.at + (dy < 0 ? 1 : -1) * (Math.abs(dy) > 160 ? 2 : 1)))]);
          window.setTimeout(() => { start.current = null; }, 0);
        } else start.current = null;
      }}
      onPointerCancel={() => { start.current = null; }}>
      <span className="v3-esheet-grip-bar" aria-hidden="true" />
    </button>
    </>
  );
}

