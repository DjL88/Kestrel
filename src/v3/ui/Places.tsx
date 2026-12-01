/**
 * The way round InFlight: four places, Add → Choose → Edit → Share, plus Jobs.
 * - Computer and tablet held sideways: a 72 px rail on the left (on the right when left-handed), the kite at the top,
 *   the places as icon and word, then Keys and Settings at the foot. Jobs is the bar along the bottom (owner, 30 Nov
 *   2026), with V2's progress line on its top edge; J still opens its receipts. A slim top bar holds the
 *   place's name and counts, the saved line, Undo and Redo, and the place's one primary button at the far right.
 * - Phone and tablet held upright: one bottom tab bar (Add, Choose, Edit, Share), with the Jobs line just above it. The top bar holds only Back and
 *   the title; the primary button, Undo and Redo sit in a 48 px thumb row in the bottom third, above the tab bar.
 * A place with nothing to show yet stays in view, says why in words, and tells you when pressed; the current place is
 * marked by a filled block behind its icon and bold words as well as colour.
 */
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { ProjectName } from './ProjectName';
import type { ShellLayout } from './dock/dockRules';
import { disabledReason, type Place, type PlaceContent } from './placeKeys';
import { Kite, ShellIcon, type ShellIconName } from './ShellIcons';
import { T, num, say } from './text';

const PLACE_WORDS: Record<Place, { label: 'placeAdd' | 'placeChoose' | 'placeEdit' | 'placeShare'; icon: ShellIconName; key: string }> = {
  add: { label: 'placeAdd', icon: 'add', key: 'A' },
  choose: { label: 'placeChoose', icon: 'choose', key: 'G' },
  edit: { label: 'placeEdit', icon: 'edit', key: 'E' },
  share: { label: 'placeShare', icon: 'share', key: 'S' },
};

export const placeName = (place: Place) => T[PLACE_WORDS[place].label];

export interface PlaceNavProps {
  place: Place;
  content: PlaceContent;
  /** Count shown on Choose (photos) and Share (ready): short text on the badge, and the same in words for screen readers. */
  badges: Partial<Record<Place, { text: string; description: string }>>;
  onPlace: (place: Place) => void;
  onBlocked: (reason: string) => void;
  jobsOpen: boolean;
  onJobs: () => void;
  running: number;
  marker: 'done' | 'failed' | null;
  /** Phone Edit, where the Jobs line steps aside: how far the first running job is, shown on Jobs. */
  percent?: number | null;
}

function PlaceButton({ place, props, className }: { place: Place; props: PlaceNavProps; className: string }) {
  const words = PLACE_WORDS[place];
  const reason = disabledReason(place, props.content);
  const current = props.place === place;
  const badge = props.badges[place];
  // The name is the place's word alone; its count or the reason it is closed is its description, in words.
  const described = reason ? T[reason] : badge?.description;
  const describedId = `${className}-${place}-about`;
  return (
    <>
    <button
      type="button"
      className={className}
      aria-current={current ? 'page' : undefined}
      aria-disabled={reason ? 'true' : undefined}
      aria-keyshortcuts={words.key}
      aria-describedby={described ? describedId : undefined}
      title={reason ? T[reason] : undefined}
      data-place={place}
      onClick={() => (reason ? props.onBlocked(T[reason]) : props.onPlace(place))}
    >
      <ShellIcon name={words.icon} size={22} />
      <span className="v3-place-word">{T[words.label]}</span>
      {badge && <span className="v3-place-badge" aria-hidden="true">{badge.text}</span>}
    </button>
    {/* Outside the button, so it describes the place without changing its name. */}
    {described && <span className="v3-sr-only" id={describedId}>{described}</span>}
    </>
  );
}

/**
 * The rail's Jobs button, shown only on a phone held sideways (500 px tall or less), where the Jobs bar along the bottom
 * steps aside so the photo keeps its height (shell.css). Everywhere else Jobs lives in the bar (no Jobs tab, owner 30 Nov).
 */
function RailJobsButton({ props }: { props: PlaceNavProps }) {
  const running = props.running > 0 ? say('badgeRunning', { count: props.running }) : null;
  return (
    <>
      <button type="button" className="v3-rail-button v3-rail-jobs" aria-expanded={props.jobsOpen} aria-keyshortcuts="J"
        aria-describedby={running ? 'v3-rail-jobs-about' : undefined} onClick={props.onJobs} data-testid="v3-jobs-button">
        <ShellIcon name="jobs" size={22} />
        <span className="v3-place-word">{T.placeJobs}</span>
        {running && (typeof props.percent === 'number'
          ? <span className="v3-place-badge v3-jobs-percent" aria-hidden="true" data-testid="v3-jobs-percent">{say('jobPercent', { value: props.percent })}</span>
          : <span className="v3-place-badge" aria-hidden="true">{num(props.running)}</span>)}
        {!running && props.marker && (
          <span className="v3-place-badge v3-marker" data-marker={props.marker}>{props.marker === 'failed' ? T.markerFailed : T.markerDone}</span>
        )}
      </button>
      {running && <span className="v3-sr-only" id="v3-rail-jobs-about">{running}</span>}
    </>
  );
}

export function Rail({ props, onKeys, onSettings }: { props: PlaceNavProps; onKeys: () => void; onSettings: () => void }) {
  return (
    <nav className="v3-rail" aria-label={T.placesLabel}>
      <h1 className="v3-rail-logo" data-testid="v3-heading">
        <Kite size={36} />
        <span className="v3-sr-only">{T.appName}</span>
      </h1>
      <div className="v3-rail-places">
        {(['add', 'choose', 'edit', 'share'] as const).map((place) => <PlaceButton key={place} place={place} props={props} className="v3-rail-button" />)}
        <RailJobsButton props={props} />
      </div>
      <div className="v3-rail-foot">
        <button type="button" className="v3-rail-button is-small" onClick={onKeys} aria-keyshortcuts="?" data-testid="v3-keys-button">
          <ShellIcon name="help" size={20} /><span className="v3-place-word">{T.keysButton}</span>
        </button>
        <button type="button" className="v3-rail-button is-small" onClick={onSettings} data-testid="v3-settings-button">
          <ShellIcon name="settings" size={20} /><span className="v3-place-word">{T.settingsButton}</span>
        </button>
      </div>
    </nav>
  );
}

export function TabBar({ props }: { props: PlaceNavProps }) {
  return (
    <nav className="v3-tabbar" aria-label={T.placesLabel} data-testid="v3-tabbar">
      {(['add', 'choose', 'edit', 'share'] as const).map((place) => <PlaceButton key={place} place={place} props={props} className="v3-tab" />)}
    </nav>
  );
}

export type SaveState = 'saved' | 'saving' | 'failed';

/** The quiet saved line. Shown only when the engine says how saving is going; it never claims a save it cannot see. */
export function SavedLine({ state, onRetry }: { state: SaveState | null; onRetry?: () => void }) {
  if (!state) return null;
  if (state === 'failed') {
    return <button type="button" className="v3-saved is-failed" onClick={onRetry}><ShellIcon name="warning" size={16} />{T.savedFailed}</button>;
  }
  return <span className="v3-saved" role="status"><ShellIcon name="saved" size={16} />{state === 'saving' ? T.savedSaving : T.savedAll}</span>;
}

export function TopBar({ layout, place, counts, project, onBack, backLabel, saveState, onRetrySave, undo, titleSlot, primarySlot, onKeys, onSettings }: {
  layout: ShellLayout;
  place: Place;
  counts: string | null;
  /** The open project's name, renamable here (desktop header). */
  project?: { name: string; onRename: (name: string) => void } | null;
  onBack: (() => void) | null;
  backLabel: string;
  saveState: SaveState | null;
  onRetrySave?: () => void;
  undo: ReactNode;
  titleSlot: Ref<HTMLDivElement>;
  primarySlot: Ref<HTMLDivElement> | null;
  onKeys: () => void;
  onSettings: () => void;
}) {
  if (layout === 'phone') {
    return (
      <header className="v3-topbar is-phone">
        {onBack ? (
          <button type="button" className="v3-shell-icon-button" onClick={onBack} aria-label={backLabel} data-testid="v3-back">
            <ShellIcon name="back" size={22} />
          </button>
        ) : <Kite size={28} />}
        <h1 className="v3-topbar-title" data-testid="v3-heading">
          <span className="v3-sr-only">{T.appName}: </span>{placeName(place)}
        </h1>
        <div className="v3-topbar-slot" ref={titleSlot} />
        <div className="v3-topbar-end">
          {undo}
          {primarySlot && <div className="v3-primary-slot" ref={primarySlot} data-testid="v3-primary-slot" />}
          <PhoneMoreMenu onKeys={onKeys} onSettings={onSettings} />
        </div>
      </header>
    );
  }
  return (
    <header className="v3-topbar">
      <div className="v3-topbar-title">
        <h2>{placeName(place)}</h2>
        {project && <ProjectName name={project.name} onRename={project.onRename} testId="v3-header-project" />}
        {counts && <span className="v3-muted">{counts}</span>}
      </div>
      <div className="v3-topbar-slot" ref={titleSlot} />
      <div className="v3-topbar-end">
        <SavedLine state={saveState} onRetry={onRetrySave} />
        {undo}
        <div className="v3-primary-slot" ref={primarySlot} data-testid="v3-primary-slot" />
      </div>
    </header>
  );
}

/**
 * Phone: the top bar's ⋯ menu on every place, holding Settings and Keys (the phone has no rail foot). A menu button with
 * menu items: arrows move, Esc closes and returns focus, a press outside closes it.
 */
export function PhoneMoreMenu({ onKeys, onSettings }: { onKeys: () => void; onSettings: () => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  // Focus goes back to the ⋯ button first, so the sheet that opens gives focus back there when it closes.
  const pick = (action: () => void) => { setOpen(false); button.current?.focus(); action(); };
  const name = `${T.settingsButton}, ${T.keysButton}`;
  return (
    <div className="v3-more-wrap">
      <button type="button" ref={button} className="v3-shell-icon-button" aria-label={name} title={name} aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen((now) => !now)} data-testid="v3-more-menu">
        <ShellIcon name="more" />
      </button>
      {open && (
        <div ref={menu} role="menu" aria-label={name} className="v3-dock-menu v3-more-menu" data-testid="v3-more-menu-list"
          onKeyDown={(event) => {
            const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
            const at = items.indexOf(document.activeElement as HTMLButtonElement);
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); button.current?.focus(); }
            else if (event.key === 'ArrowDown') { event.preventDefault(); items[(at + 1) % items.length]?.focus(); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
            else if (event.key === 'Tab') setOpen(false);
          }}>
          <button type="button" role="menuitem" onClick={() => pick(onSettings)} data-testid="v3-settings-button">
            <ShellIcon name="settings" size={18} /><span>{T.settingsButton}</span>
          </button>
          <button type="button" role="menuitem" onClick={() => pick(onKeys)} data-testid="v3-keys-button">
            <ShellIcon name="help" size={18} /><span>{T.keysButton}</span>
          </button>
        </div>
      )}
    </div>
  );
}

/** Undo and Redo, for the top bar or the thumb row. */
export function UndoRedo({ onUndo, onRedo }: { onUndo: () => void; onRedo: () => void }) {
  return (
    <span className="v3-undo-redo">
      <button type="button" className="v3-shell-button" onClick={onUndo} aria-keyshortcuts="Control+Z Meta+Z"><ShellIcon name="undo" size={18} /><span>{T.undo}</span></button>
      <button type="button" className="v3-shell-button" onClick={onRedo} aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z"><ShellIcon name="redo" size={18} /><span>{T.redo}</span></button>
    </span>
  );
}

/** Phone: the primary button, Undo and Redo in one 48 px row in thumb reach. Empty when the place has none. */
export function ThumbRow({ undo, primarySlot }: { undo: ReactNode; primarySlot: Ref<HTMLDivElement> }) {
  return (
    <div className="v3-thumbrow" role="group" aria-label={T.actionsLabel} data-testid="v3-thumbrow">
      {undo}
      <div className="v3-primary-slot" ref={primarySlot} data-testid="v3-primary-slot" />
    </div>
  );
}
