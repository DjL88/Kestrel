/**
 * A place's stage and its panel, with V2's docking (src/v2/ui/shell/DockPanel.tsx) restyled for V3:
 * - the panel docks on the right or the left, floats (drag it by its header, or focus its grip and use the arrow keys),
 *   or collapses so the photo gets the whole width, with one button to bring it back;
 * - the choice is remembered per panel and per screen size (rules in dockLayout.ts);
 * - Ctrl/Cmd+Shift+D walks right, left, floating, collapsed (the shell sends it to the panel with focus, else the first);
 * - phones never float: the panel is the sheet under the photo (the place styles its own sheet).
 * Use it in a place as `<DockLayout panelId="edit" title={T.placeEdit} panel={<PhotoPanel … />}>{stage}</DockLayout>`.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { chordLabel } from '../../../v2/ui/commands/keymap';
import { isMacPlatform } from '../input/commands';
import { useShell } from '../shellContext';
import { ShellIcon, type ShellIconName } from '../ShellIcons';
import { T, say } from '../text';
import {
  DEFAULT_DOCK, clampFloat, dockStorageKey, firstFloatPosition, nextDockPlace, nudgeFloat, parseDockState, shownDock,
  type DockPlace, type DockState, type FloatBounds, type ShellLayout,
} from './dockRules';

export const DOCK_PANEL_WIDTH = 360;

const PLACE_WORDS: readonly { place: DockPlace; icon: ShellIconName; label: 'dockRight' | 'dockLeft' | 'dockFloat' | 'dockCollapse' }[] = [
  { place: 'right', icon: 'dockRight', label: 'dockRight' },
  { place: 'left', icon: 'dockLeft', label: 'dockLeft' },
  { place: 'float', icon: 'float', label: 'dockFloat' },
  { place: 'collapsed', icon: 'collapse', label: 'dockCollapse' },
];

const MESSAGE: Record<DockPlace, 'msgDockRight' | 'msgDockLeft' | 'msgDockFloat' | 'msgDockCollapsed'> = {
  right: 'msgDockRight', left: 'msgDockLeft', float: 'msgDockFloat', collapsed: 'msgDockCollapsed',
};

function bounds(): FloatBounds {
  const width = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const height = typeof window === 'undefined' ? 800 : window.innerHeight;
  return { viewWidth: width, viewHeight: height, panelWidth: DOCK_PANEL_WIDTH, keepVisible: 160, top: 56, margin: 12 };
}

/** The panel's place for this screen size, read from and saved to this browser. */
export function useDockState(panelId: string, layout: ShellLayout): [DockState, (change: (now: DockState) => DockState) => void] {
  const key = dockStorageKey(panelId, layout);
  const read = useCallback(() => {
    try { return parseDockState(localStorage.getItem(key)); } catch { return DEFAULT_DOCK; }
  }, [key]);
  const [state, setState] = useState<DockState>(read);
  useEffect(() => { setState(read()); }, [read]);
  const update = useCallback((change: (now: DockState) => DockState) => {
    setState((now) => {
      const next = change(now);
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* remembered for this window only */ }
      return next;
    });
  }, [key]);
  return [state, update];
}

/** How far a docked panel's header is dragged before the panel floats. */
const UNDOCK_PX = 24;

export function DockLayout({ panelId, title, panel, children, className = '' }: {
  panelId: string;
  title: string;
  panel: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const { layout, docks, say: tell } = useShell();
  const [state, update] = useDockState(panelId, layout);
  const shown = shownDock(state, layout);
  const panelRef = useRef<HTMLElement>(null);
  const showRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const place = useCallback((next: DockPlace) => {
    update((now) => {
      if (next !== 'float' || (now.x !== null && now.y !== null)) return { ...now, place: next };
      const start = firstFloatPosition(bounds());
      return { place: next, x: start.x, y: start.y };
    });
    tell('info', next === 'collapsed' ? say(MESSAGE[next], { keys: chordLabel('Mod+Shift+KeyD', isMacPlatform()) }) : T[MESSAGE[next]]);
  }, [update, tell]);

  // Ctrl/Cmd+Shift+D reaches this panel through the shell's dock registry.
  const latest = useRef({ state, place });
  latest.current = { state, place };
  useEffect(() => docks.add({
    id: panelId,
    cycle: () => latest.current.place(nextDockPlace(latest.current.state.place)),
    element: () => panelRef.current ?? showRef.current,
  }), [docks, panelId]);

  // A floating panel stays reachable when the window shrinks.
  useEffect(() => {
    if (shown !== 'float') return undefined;
    const keep = () => update((now) => (now.x === null || now.y === null ? now : { ...now, ...clampFloat(now.x, now.y, bounds()) }));
    keep();
    window.addEventListener('resize', keep);
    return () => window.removeEventListener('resize', keep);
  }, [shown, update]);

  // Dragging the header moves a floating panel; dragging a docked panel's header more than a few pixels floats it
  // under the pointer (as in V2), and it then moves with the drag.
  const drag = useRef<{ x: number; y: number; fromX: number; fromY: number; docked: boolean } | null>(null);
  const down = (event: ReactPointerEvent<HTMLElement>) => {
    if ((shown !== 'float' && shown !== 'left' && shown !== 'right') || (event.target as HTMLElement).closest('button, select, input')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const box = panelRef.current?.getBoundingClientRect();
    const docked = shown !== 'float';
    drag.current = { x: event.clientX, y: event.clientY, fromX: docked ? box?.left ?? 0 : state.x ?? 0, fromY: docked ? box?.top ?? 0 : state.y ?? 0, docked };
  };
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const from = drag.current;
    if (!from) return;
    if (from.docked) {
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) < UNDOCK_PX) return;
      from.docked = false;
      const at = clampFloat(from.fromX + event.clientX - from.x, from.fromY + event.clientY - from.y, bounds());
      update((now) => ({ ...now, ...at }));
      place('float');
      return;
    }
    const next = clampFloat(from.fromX + event.clientX - from.x, from.fromY + event.clientY - from.y, bounds());
    update((now) => ({ ...now, ...next }));
  };
  const up = () => { drag.current = null; };

  if (shown === 'sheet') {
    return (
      <div className={`v3-dock ${className}`} data-dock="sheet" data-panel-id={panelId}>
        <div className="v3-dock-stage">{children}</div>
        <section className="v3-dock-panel is-sheet" aria-label={say('panelLabel', { title })} ref={panelRef}>{panel}</section>
      </div>
    );
  }

  const header = (
    <div className="v3-dock-head" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {shown === 'float' && (
        <button type="button" className="v3-shell-icon-button is-small v3-dock-grip" aria-label={say('dockGrip', { title })}
          data-testid="v3-dock-grip"
          onKeyDown={(event) => {
            const next = nudgeFloat({ x: state.x ?? 0, y: state.y ?? 0 }, event.key, event.shiftKey, bounds());
            if (!next) return;
            event.preventDefault();
            update((now) => ({ ...now, ...next }));
          }}>
          <ShellIcon name="grip" size={16} />
        </button>
      )}
      <h2 className="v3-dock-title">{title}</h2>
      <div className="v3-dock-menu-wrap">
        <button type="button" className="v3-shell-icon-button is-small" aria-haspopup="menu" aria-expanded={menuOpen}
          aria-label={say('dockMenu', { title })} onClick={() => setMenuOpen((open) => !open)} data-testid="v3-dock-menu"
          aria-keyshortcuts="Control+Shift+D Meta+Shift+D">
          <ShellIcon name="more" size={18} />
        </button>
        {menuOpen && <DockMenu current={state.place} title={title} onPick={(next) => { setMenuOpen(false); if (next !== state.place) place(next); }} onClose={() => setMenuOpen(false)} />}
      </div>
      <button type="button" className="v3-shell-icon-button is-small" aria-label={T.dockCollapse} onClick={() => place('collapsed')} data-testid="v3-dock-collapse">
        <ShellIcon name="collapse" size={18} />
      </button>
    </div>
  );

  const panelBox = (
    <section
      ref={panelRef}
      className={`v3-dock-panel is-${shown}`}
      aria-label={say('panelLabel', { title })}
      data-testid="v3-dock-panel"
      data-dock={shown}
      style={shown === 'float' ? { left: state.x ?? undefined, top: state.y ?? undefined, width: DOCK_PANEL_WIDTH } : undefined}
    >
      {header}
      <div className="v3-dock-body">{panel}</div>
    </section>
  );

  const host = shown === 'float' && typeof document !== 'undefined' ? document.querySelector('.v3-root') : null;
  return (
    <div className={`v3-dock ${className}`} data-dock={shown} data-panel-id={panelId}>
      {shown === 'left' && panelBox}
      <div className="v3-dock-stage">{children}</div>
      {shown === 'right' && panelBox}
      {shown === 'float' && (host ? createPortal(panelBox, host) : panelBox)}
      {shown === 'collapsed' && (
        <button type="button" ref={showRef} className="v3-dock-show" onClick={() => place('right')} data-testid="v3-dock-show">
          <ShellIcon name="dockRight" size={18} /><span>{say('dockShow', { title })}</span>
        </button>
      )}
    </div>
  );
}

function DockMenu({ current, title, onPick, onClose }: { current: DockPlace; title: string; onPick: (place: DockPlace) => void; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const away = (event: PointerEvent) => { if (!menu.current?.parentElement?.contains(event.target as Node)) onClose(); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [onClose]);
  return (
    <div
      ref={menu}
      role="menu"
      aria-label={say('dockMenu', { title })}
      className="v3-dock-menu"
      data-testid="v3-dock-menu-list"
      onKeyDown={(event) => {
        const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])];
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); (menu.current?.previousElementSibling as HTMLElement | null)?.focus(); }
        else if (event.key === 'ArrowDown') { event.preventDefault(); items[(at + 1) % items.length]?.focus(); }
        else if (event.key === 'ArrowUp') { event.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
        else if (event.key === 'Tab') onClose();
      }}
    >
      {PLACE_WORDS.map((item) => (
        <button key={item.place} type="button" role="menuitemradio" aria-checked={current === item.place} data-testid={`v3-dock-${item.place}`}
          onClick={() => onPick(item.place)}>
          <ShellIcon name={item.icon} size={16} />
          <span>{T[item.label]}</span>
          {current === item.place && <ShellIcon name="tick" size={14} />}
        </button>
      ))}
    </div>
  );
}
