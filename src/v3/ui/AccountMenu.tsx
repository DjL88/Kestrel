/**
 * The account menu (owner, 1 Dec: "the Settings menu follows Claude's username, bottom left, with a simple menu").
 * - Computer and tablet held sideways: one button at the foot of the rail, your initial in a circle (or the settings
 *   wheel when nobody is signed in) over your first name or "Settings". It opens a short menu beside the rail.
 * - Phone: the same menu from the top bar's ⋯ button (the phone has no rail foot).
 * The menu says who is signed in, or that no account is needed, then Settings, Keyboard shortcuts, Language, About,
 * and Sign in or Sign out. Accounts stay optional: every item but the last works signed out, offline.
 * A menu button with menu items: arrows move, Home and End jump, Esc closes and gives focus back, a press outside closes.
 * The menu is placed with fixed coordinates, so the rail's own scrolling never clips it, and it never covers the photo
 * for longer than it is open.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { chordLabel } from '../../v2/ui/commands/keymap';
import { chordsFor, type V3CommandId } from './input/commands';
import { ShellIcon, type ShellIconName } from './ShellIcons';
import { T, say } from './text';

export interface AccountMenuActions {
  /** Who is signed in: their name (may be empty) when signed in, null when nobody is. */
  signedInName: string | null;
  isMac: boolean;
  /** A keyboard is here (a computer, or one seen on a tablet or phone): only then is Keyboard shortcuts offered. */
  keyboard?: boolean;
  onSettings: () => void;
  onKeys: () => void;
  onLanguage: () => void;
  onAbout: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

/** The first word of a name, for the rail's short label. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

/** The letter in the circle: the name's first letter in capitals, or null (the settings wheel shows instead). */
export function initialOf(name: string | null): string | null {
  const first = name?.trim().codePointAt(0);
  return first === undefined ? null : String.fromCodePoint(first).toLocaleUpperCase();
}

/**
 * Where the menu goes: beside the rail button with its foot level with the button's foot (towards the photo, so left
 * of a right-hand rail), or on a phone under the ⋯ button at the right edge. Measured from the button as it is pressed,
 * before the menu is drawn, so the menu never nudges what it measures.
 */
function placeBeside(box: DOMRect, variant: 'rail' | 'phone', side: 'left' | 'right'): CSSProperties {
  const gap = 8;
  if (variant === 'phone') return { top: box.bottom + 4, right: Math.max(gap, window.innerWidth - box.right) };
  if (side === 'left') return { bottom: Math.max(gap, window.innerHeight - box.bottom), right: window.innerWidth - box.left + gap };
  return { bottom: Math.max(gap, window.innerHeight - box.bottom), left: box.right + gap };
}

function Item({ icon, label, chord, isMac, onPick, testId }: {
  icon: ShellIconName | null; label: string; chord?: V3CommandId; isMac: boolean; onPick: () => void; testId?: string;
}) {
  const keys = chord ? chordsFor(chord, isMac) : [];
  return (
    <button type="button" role="menuitem" onClick={onPick} data-testid={testId} aria-keyshortcuts={keys.length ? keys.join(' ') : undefined}>
      {icon ? <ShellIcon name={icon} size={16} /> : <i className="v3-account-menu-gap" aria-hidden="true" />}
      <span>{label}</span>
      {keys[0] && <kbd className="v3-account-menu-key" aria-hidden="true">{chordLabel(keys[0], isMac)}</kbd>}
    </button>
  );
}

export function AccountMenu({ variant, actions, side = 'right' }: {
  variant: 'rail' | 'phone';
  actions: AccountMenuActions;
  /** Rail only: which way the menu opens (left when the rail is on the right for left-handed use). */
  side?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const { signedInName, isMac } = actions;
  const signedIn = signedInName !== null;
  const name = signedInName?.trim() ? signedInName.trim() : null;
  const initial = initialOf(name);

  const toggle = () => {
    if (!open && button.current) setPlace(placeBeside(button.current.getBoundingClientRect(), variant, side));
    setOpen((now) => !now);
  };

  useEffect(() => {
    if (!open) return undefined;
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    // A phone's address bar or a window resize moves the button: the menu follows it rather than closing under a finger.
    const follow = () => { if (button.current) setPlace(placeBeside(button.current.getBoundingClientRect(), variant, side)); };
    document.addEventListener('pointerdown', away);
    window.addEventListener('resize', follow);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('resize', follow); };
  }, [open, variant, side]);

  // Focus goes back to the menu button first, so a sheet that opens gives focus back there when it closes.
  const pick = (action: () => void) => () => { setOpen(false); button.current?.focus(); action(); };
  const label = name ? say('accountMenuNamed', { name }) : T.accountMenuName;

  let trigger: ReactNode;
  if (variant === 'phone') {
    trigger = <ShellIcon name="more" />;
  } else {
    trigger = (
      <>
        {initial
          ? <span className="v3-account-avatar" aria-hidden="true">{initial}</span>
          : <ShellIcon name="settings" size={20} />}
        <span className="v3-place-word v3-account-word" aria-hidden="true">{name ? firstName(name) : T.settingsButton}</span>
      </>
    );
  }

  return (
    <div className={variant === 'phone' ? 'v3-more-wrap' : 'v3-account-wrap'}>
      <button
        type="button"
        ref={button}
        className={variant === 'phone' ? 'v3-shell-icon-button' : 'v3-rail-button is-small v3-account-button'}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        data-testid="v3-more-menu"
      >
        {trigger}
      </button>
      {open && (
        <div ref={menu} role="menu" aria-label={label} className="v3-account-menu" style={place} data-testid="v3-more-menu-list"
          onKeyDown={(event) => {
            const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
            const at = items.indexOf(document.activeElement as HTMLButtonElement);
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); button.current?.focus(); }
            else if (event.key === 'ArrowDown') { event.preventDefault(); items[(at + 1) % items.length]?.focus(); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
            else if (event.key === 'Home') { event.preventDefault(); items[0]?.focus(); }
            else if (event.key === 'End') { event.preventDefault(); items[items.length - 1]?.focus(); }
            else if (event.key === 'Tab') setOpen(false);
          }}>
          <div className="v3-account-menu-who" data-testid="v3-account-menu-who">
            <strong>{signedIn ? (name ?? T.accountSignedInNoName) : T.accountSignedOut}</strong>
            <span className="v3-muted">{signedIn ? T.accountSignedInNoName : T.accountHintLine}</span>
          </div>
          <div role="separator" className="v3-account-menu-line" />
          <Item icon="settings" label={T.settingsButton} chord="app.settings" isMac={isMac} onPick={pick(actions.onSettings)} testId="v3-settings-button" />
          {actions.keyboard !== false && <Item icon="keyboard" label={T.menuShortcuts} chord="help.keys" isMac={isMac} onPick={pick(actions.onKeys)} testId="v3-keys-button" />}
          <Item icon={null} label={T.languageHeading} isMac={isMac} onPick={pick(actions.onLanguage)} testId="v3-menu-language" />
          <Item icon={null} label={T.aboutHeading} isMac={isMac} onPick={pick(actions.onAbout)} testId="v3-menu-about" />
          <div role="separator" className="v3-account-menu-line" />
          {signedIn
            ? <Item icon={null} label={T.accountSignOut} isMac={isMac} onPick={pick(actions.onSignOut)} testId="v3-menu-sign-out" />
            : <Item icon={null} label={T.accountSignInShort} isMac={isMac} onPick={pick(actions.onSignIn)} testId="v3-menu-sign-in" />}
        </div>
      )}
    </div>
  );
}
