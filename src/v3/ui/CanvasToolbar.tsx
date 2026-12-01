/**
 * The Edit canvas's toolbar, V2's bottom-right cluster brought into V3 (owner, 30 Nov): Out · % · In · Fit, then Grid
 * (off → thirds → 3×3 → 4×4), then what is drawn on the photo, then the filmstrip, Focus (hide the panels) and Full
 * screen. Every button keeps its place and its width whatever state it is in: a label that changes ("Grid" / "Thirds",
 * "Full screen" / "Exit") reserves the room of its longest word, and a button that only sometimes applies is disabled,
 * never removed (owner: "clicking buttons often moves position of buttons, e.g. zoom"). Icons are V2's own
 * (BrandIcon, by import); every control has a one-line tooltip with its key.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import BrandIcon, { type BrandIconName } from '../../v2/ui/icons/BrandIcon';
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
  icon: BrandIconName;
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
      <BrandIcon name={icon} size={15} />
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
  /** Phone: the short set (zoom toggle, Grid, Full screen). */
  phone?: boolean;
  /** Edit's Zoom to eye (E): also offered in the zoom menu, so it is reachable where the row has no room for its button. */
  onZoomEye?: () => void;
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
          <ToolButton icon="minus" word={T.zoomOutShort} tip={T.zoomOutTip} label={T.zoomOut} keys="-" disabled={fitted} onClick={() => props.onStep(-1)} testId="v3-zoom-out" />
          <ZoomMenu percent={percent} fitted={fitted} onFit={props.onFit} onPercent={props.onPercent} onZoomEye={props.onZoomEye} />
          <ToolButton icon="plus" word={T.zoomInShort} tip={T.zoomInTip} label={T.zoomIn} keys="+" onClick={() => props.onStep(1)} testId="v3-zoom-in" />
          <ToolButton icon="fit" word={T.zoomFitShort} tip={T.zoomFitTip} label={T.zoomFit} keys="0" pressed={fitted} onClick={props.onFit} testId="v3-zoom-fit" />
        </div>
      )}
      {!phone && <span className="v3-canvas-rule" aria-hidden="true" />}
      <ToolButton icon="grid" words={gridWords} word={gridWord} tip={T.gridTip} label={say('gridNow', { name: gridName })} keys="O"
        pressed={grid !== 'off'} onClick={props.onGrid} testId="v3-grid-toggle" />
      {props.marks}
      {!phone && <span className="v3-canvas-rule" aria-hidden="true" />}
      {!phone && (
        <ToolButton icon="panel-collapse" words={[T.focusMode, T.focusModeExit]} word={focusMode ? T.focusModeExit : T.focusMode}
          tip={focusMode ? T.focusModeExitTip : T.focusModeTip} keys="Shift+F" pressed={focusMode} onClick={props.onFocusMode} testId="v3-focus-mode" />
      )}
      <ToolButton icon={fullScreen ? 'collapse' : 'expand'} words={[T.fullScreen, T.fullScreenExit]} word={fullScreen ? T.fullScreenExit : T.fullScreen}
        tip={fullScreen ? T.fullScreenExitTip : T.fullScreenTip} label={fullScreen ? T.fullScreenExitTip : T.fullScreen} keys="F" pressed={fullScreen}
        onClick={props.onFullScreen} testId="v3-full-screen" />
    </div>
  );
}

/** V2's "%" button: the zoom in true percent, and a small menu of Fit, 100% and 200%. */
function ZoomMenu({ percent, fitted, onFit, onPercent, onZoomEye }: {
  percent: number; fitted: boolean; onFit: () => void; onPercent: (fraction: number) => void; onZoomEye?: () => void;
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
        {say('shareValue', { value: percent })}
      </button>
      {open && (
        <div ref={menu} role="menu" className="v3-zoom-menu" aria-label={T.canvasToolbar} data-testid="v3-zoom-menu"
          onKeyDown={(event) => {
            const all = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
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
            <button type="button" role="menuitem" aria-keyshortcuts="E" data-testid="v3-zoom-eye-item" onClick={() => { onZoomEye(); close(true); }}>
              <span>{T.zoomEye}</span><kbd aria-hidden="true">E</kbd>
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
