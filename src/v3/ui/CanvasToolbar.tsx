/**
 * The bar under the photo, simplified (owner's vision board, signed off 1 Dec 2026): zoom (− level +, the level opens
 * Fit, 100%, 200% and Zoom to eye), Grid, then one View menu for everything else (what is drawn on the photo, the picks
 * strip, Focus, Zoom to eye). After | Before and Compare sit before it (EditPicture.tsx); Full screen is in the top bar
 * (EditScreen.tsx) on a computer and tablet, and stays in this bar on a phone. Every button keeps its place and width
 * whatever state it is in (owner: "clicking buttons often moves position of buttons"): a label that changes reserves the
 * room of its longest word, and a button that only sometimes applies is disabled, never removed.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Icon, type IconName } from './Icons';
import { ShellIcon } from './ShellIcons';
import { GRID_MODES, GRID_WORDS, type GridMode } from './canvasTools';
import { T, say, type TextKey } from './text';

/** A label that always takes the width of its longest word, so a button never changes size when its word changes. */
export function SteadyLabel({ words, shown }: { words: readonly string[]; shown: string }) {
  return (
    <span className="v3-steady">
      {words.map((word) => <span key={word} aria-hidden={word === shown ? undefined : true} data-shown={word === shown ? 'true' : 'false'}>{word}</span>)}
    </span>
  );
}

function ToolButton({ icon, words, word, tip, keys, pressed, disabled, onClick, testId, label }: {
  icon: IconName;
  words?: readonly string[];
  word: string;
  tip: string;
  keys?: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  testId: string;
  label?: string;
}) {
  return (
    <button type="button" className="v3-canvas-tool" title={tip} aria-label={label ?? word} aria-pressed={pressed} aria-keyshortcuts={keys}
      disabled={disabled} onClick={onClick} data-testid={testId}>
      <Icon name={icon} size={15} />
      <SteadyLabel words={words ?? [word]} shown={word} />
    </button>
  );
}

export interface CanvasToolbarProps {
  /** The zoom in true percent of the original's pixels. */
  percent: number;
  fitted: boolean;
  onFit: () => void;
  onPercent: (fraction: number) => void;
  onStep: (direction: 1 | -1) => void;
  grid: GridMode;
  onGrid: () => void;
  focusMode: boolean;
  onFocusMode: () => void;
  fullScreen: boolean;
  onFullScreen: () => void;
  /** What is drawn on the photo (Show on photo, Share shapes, Marks off), filmstrip: placed between Grid and Focus. */
  marks?: ReactNode;
  /** More switches for the View menu's Panels group (the picks strip), before Focus. */
  panelItems?: ReactNode;
  /** Phone: the short set (zoom toggle, Grid, Full screen). */
  phone?: boolean;
  /** Edit's Zoom to eye (E): also offered in the zoom menu, so it is reachable where the row has no room for its button. */
  onZoomEye?: () => void;
  /** "This photo" from the picture (where it comes from, its size, full detail): first in the View panel. */
  about?: ReactNode;
  /** What the zoom item says it will do for this photo ("Zoom to eye", "to focus", "to subject", "to centre"). */
  zoomWord?: string;
  zoomTarget?: 'eye' | 'focus' | 'subject' | 'centre';
}

export function CanvasToolbar(props: CanvasToolbarProps) {
  const { percent, fitted, grid, focusMode, fullScreen, phone } = props;
  const gridWords = GRID_MODES.map((mode) => T[GRID_WORDS[mode]]);
  const gridWord = T[GRID_WORDS[grid]];
  const gridName = grid === 'off' ? T.gridNone : gridWord;
  return (
    <div className="v3-canvas-toolbar" role="group" aria-label={T.canvasToolbar} data-testid="v3-canvas-toolbar">
      {!phone && (
        <div className="v3-canvas-zoom" role="group" aria-label={say('zoomLevel', { value: percent })}>
          <button type="button" className="v3-canvas-tool is-icon" title={T.zoomOutTip} aria-label={T.zoomOut} aria-keyshortcuts="-" disabled={fitted}
            onClick={() => props.onStep(-1)} data-testid="v3-zoom-out"><Icon name="minus" /></button>
          <ZoomMenu percent={percent} fitted={fitted} onFit={props.onFit} onPercent={props.onPercent} onZoomEye={props.onZoomEye} zoomWord={props.zoomWord} zoomTarget={props.zoomTarget} />
          <button type="button" className="v3-canvas-tool is-icon" title={T.zoomInTip} aria-label={T.zoomIn} aria-keyshortcuts="+"
            onClick={() => props.onStep(1)} data-testid="v3-zoom-in"><Icon name="add" /></button>
        </div>
      )}
      {!phone && <span className="v3-canvas-rule" aria-hidden="true" />}
      <ToolButton icon="grid" words={gridWords} word={gridWord} tip={T.gridTip} label={say('gridNow', { name: gridName })} keys="O"
        pressed={grid !== 'off'} onClick={props.onGrid} testId="v3-grid-toggle" />
      <ViewMenu>
        <div className="v3-view-group" role="group" aria-labelledby="v3-view-group-photo">
          <p className="v3-view-group-head" id="v3-view-group-photo">{T.viewGroupOnPhoto}</p>
          {props.marks}
        </div>
        <div className="v3-view-group" role="group" aria-labelledby="v3-view-group-panels">
          <p className="v3-view-group-head" id="v3-view-group-panels">{T.viewGroupPanels}</p>
          {!phone && props.about}
          {props.panelItems}
          <button type="button" className="v3-view-item" aria-pressed={focusMode} aria-keyshortcuts="Shift+F" onClick={props.onFocusMode}
            title={focusMode ? T.focusModeExitTip : T.focusModeTip} data-testid="v3-focus-mode">
            <Icon name="focusMode" /><span>{focusMode ? T.focusModeExit : T.focusMode}</span>
          </button>
        </div>
      </ViewMenu>
      {/* Phone: always here. Computer and tablet: here only while full screen is on (the top bar is hidden behind it then). */}
      {(phone || fullScreen) && (
        <ToolButton icon={fullScreen ? 'collapse' : 'expand'} words={[T.fullScreen, T.fullScreenExit]} word={fullScreen ? T.fullScreenExit : T.fullScreen}
          tip={fullScreen ? T.fullScreenExitTip : T.fullScreenTip} label={fullScreen ? T.fullScreenExitTip : T.fullScreen} keys="F" pressed={fullScreen}
          onClick={props.onFullScreen} testId="v3-full-screen" />
      )}
    </div>
  );
}

/** Full screen as an icon button for the top bar (computer and tablet), left of Undo and Redo. */
export function FullScreenButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="v3-shell-icon-button v3-full-screen-top" aria-pressed={on} aria-keyshortcuts="F"
      aria-label={on ? T.fullScreenExitTip : T.fullScreen} title={on ? T.fullScreenExitTip : T.fullScreenTip} onClick={onToggle} data-testid="v3-full-screen">
      <Icon name={on ? 'collapse' : 'expand'} size={20} />
    </button>
  );
}

/**
 * One "View ▾" button for the rarer ways of seeing the photo. A small panel under it (a disclosure, not a menu, since it
 * holds a list box and switches): Esc or a press outside closes it and gives focus back.
 */
function ViewMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setOpen(false);
    };
    // Esc closes the panel wherever focus is (on View itself too), and goes no further: it must not also mean Back,
    // which in Edit opens the picks grid over everything (that left a click on the rail waiting for ever).
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      button.current?.focus();
    };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', escape, true);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', escape, true); };
  }, [open]);
  return (
    <span className="v3-view-menu-wrap">
      <button ref={button} type="button" className="v3-canvas-tool" aria-expanded={open} aria-controls="v3-view-panel" title={T.viewMenuTip}
        onClick={() => setOpen((now) => !now)} data-testid="v3-view-menu">
        <span>{T.viewMenu}</span><ShellIcon name={open ? 'down' : 'up'} size={16} />
      </button>
      <div ref={panel} id="v3-view-panel" role="group" aria-label={T.viewMenuLabel} className="v3-view-panel" hidden={!open} data-testid="v3-view-panel"
        onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); button.current?.focus(); } }}>
        {children}
      </div>
    </span>
  );
}

/** V2's "%" button: the zoom in true percent, and a small menu of Fit, 100% and 200%. */
function ZoomMenu({ percent, fitted, onFit, onPercent, onZoomEye, zoomWord = T.zoomEye, zoomTarget }: {
  percent: number; fitted: boolean; onFit: () => void; onPercent: (fraction: number) => void; onZoomEye?: () => void;
  zoomWord?: string; zoomTarget?: 'eye' | 'focus' | 'subject' | 'centre';
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useCallback((focus: boolean) => { setOpen(false); if (focus) button.current?.focus(); }, []);
  useEffect(() => {
    if (!open) return undefined;
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const away = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) close(false);
    };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [open, close]);
  const items: { id: string; word: TextKey; run: () => void; current: boolean }[] = [
    { id: 'fit', word: 'zoomFit', run: onFit, current: fitted },
    { id: '100', word: 'zoom100', run: () => onPercent(1), current: percent === 100 },
    { id: '200', word: 'zoom200', run: () => onPercent(2), current: percent === 200 },
  ];
  return (
    <span className="v3-zoom-menu-wrap">
      <button ref={button} type="button" className="v3-canvas-tool v3-zoom-level" title={say('zoomMenuTip', { value: percent })}
        aria-label={say('zoomMenuTip', { value: percent })} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((now) => !now)}
        data-testid="v3-zoom-percent">
        {fitted ? T.zoomFitShort : say('shareValue', { value: percent })}
      </button>
      {open && (
        <div ref={menu} role="menu" className="v3-zoom-menu" aria-label={T.canvasToolbar} data-testid="v3-zoom-menu"
          onKeyDown={(event) => {
            const all = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? [])];
            const at = all.indexOf(document.activeElement as HTMLButtonElement);
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
            else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              all[(at + (event.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
            } else if (event.key === 'Tab') close(false);
          }}>
          {items.map((item) => (
            <button key={item.id} type="button" role="menuitemradio" aria-checked={item.current} data-testid={`v3-zoom-${item.id}`}
              onClick={() => { item.run(); close(true); }}>
              <span>{T[item.word]}</span>{item.current && <span aria-hidden="true">✓</span>}
            </button>
          ))}
          {onZoomEye && (
            <button type="button" role="menuitem" aria-keyshortcuts="E" data-testid="v3-zoom-eye-item" data-target={zoomTarget} onClick={() => { onZoomEye(); close(true); }}>
              <span>{zoomWord}</span><kbd aria-hidden="true">E</kbd>
            </button>
          )}
        </div>
      )}
    </span>
  );
}

/**
 * Full screen for one element (the photo and its toolbar) through the Fullscreen API, with Esc (the browser's own) and
 * the same button to leave. Where the API is missing or refused (an iPhone, a locked-down frame) `onRefused` runs: the
 * Edit place then hides its panels instead and says so.
 */
export function useFullScreen(target: RefObject<HTMLElement | null>, onRefused: () => void): [boolean, () => void, () => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const update = () => setOn(Boolean(document.fullscreenElement) && document.fullscreenElement === target.current);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, [target]);
  const leave = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
  }, []);
  const toggle = useCallback(() => {
    const element = target.current;
    if (document.fullscreenElement) { leave(); return; }
    if (!element || typeof element.requestFullscreen !== 'function' || document.fullscreenEnabled === false) { onRefused(); return; }
    element.requestFullscreen().catch(() => onRefused());
  }, [target, leave, onRefused]);
  // Leaving the place leaves full screen.
  useEffect(() => () => { if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined); }, []);
  return [on, toggle, leave];
}
