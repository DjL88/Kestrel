/**
 * Line icons for the shell (rail, tab bar, top bar, docking). Like `Icons.tsx`, every icon sits beside a word or has a
 * name of its own on its button, so the drawings are hidden from screen readers. The kite is the InFlight mark.
 */
import type { ReactNode } from 'react';

/** Shell icons: 20 px on the rail, bars and sheets; 16 px in menus and dense rows (one size per role, never scaled). */
export function shellIconSize(size: number | undefined): number {
  return size !== undefined && size <= 17 ? 16 : size !== undefined && size > 24 ? size : 20;
}

function Svg({ children, size }: { children: ReactNode; size?: number }) {
  const px = shellIconSize(size);
  return (
    <svg width={px} height={px} className="v3-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export type ShellIconName =
  | 'add' | 'choose' | 'edit' | 'share' | 'jobs' | 'settings' | 'help' | 'back' | 'close' | 'more' | 'grip'
  | 'dockLeft' | 'dockRight' | 'float' | 'collapse' | 'undo' | 'redo' | 'tick' | 'warning' | 'saved' | 'up' | 'down'
  | 'account' | 'appearance' | 'folder' | 'keyboard' | 'devices' | 'plug' | 'autoCorrect' | 'search' | 'reset' | 'next'
  | 'language' | 'about' | 'signIn' | 'signOut';

export function ShellIcon({ name, size }: { name: ShellIconName; size?: number }) {
  switch (name) {
    case 'add': return <Svg size={size}><path d="M12 5v14M5 12h14" /></Svg>;
    case 'choose': return <Svg size={size}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></Svg>;
    case 'edit': return <Svg size={size}><path d="M4 20h4L19 9l-4-4L4 16z" /></Svg>;
    case 'share': return <Svg size={size}><rect x="3" y="6" width="8" height="12" rx="1" /><rect x="14" y="4" width="7" height="9" rx="1" /></Svg>;
    case 'jobs': return <Svg size={size}><path d="M4 6h16M4 12h10M4 18h13" /></Svg>;
    // A cog with eight teeth (owner, 1 Dec: the old spokes read as a sun).
    case 'settings': return <Svg size={size}><path d="M19.3 9.9L21.9 10.4L21.9 13.6L19.3 14.1L18.6 15.7L20.1 17.9L17.9 20.1L15.7 18.6L14.1 19.3L13.6 21.9L10.4 21.9L9.9 19.3L8.3 18.6L6.1 20.1L3.9 17.9L5.4 15.7L4.7 14.1L2.1 13.6L2.1 10.4L4.7 9.9L5.4 8.3L3.9 6.1L6.1 3.9L8.3 5.4L9.9 4.7L10.4 2.1L13.6 2.1L14.1 4.7L15.7 5.4L17.9 3.9L20.1 6.1L18.6 8.3Z" /><circle cx="12" cy="12" r="3" /></Svg>;
    case 'help': return <Svg size={size}><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01" /></Svg>;
    case 'back': return <Svg size={size}><path d="m15 5-7 7 7 7" /></Svg>;
    case 'close': return <Svg size={size}><path d="M6 6l12 12M18 6 6 18" /></Svg>;
    case 'more': return <Svg size={size}><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></Svg>;
    case 'grip': return <Svg size={size}><circle cx="9" cy="6" r="1" /><circle cx="15" cy="6" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="9" cy="18" r="1" /><circle cx="15" cy="18" r="1" /></Svg>;
    case 'dockLeft': return <Svg size={size}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></Svg>;
    case 'dockRight': return <Svg size={size}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></Svg>;
    case 'float': return <Svg size={size}><rect x="3" y="4" width="18" height="16" rx="2" strokeDasharray="3 2" /><rect x="11" y="8" width="7" height="8" rx="1" /></Svg>;
    case 'collapse': return <Svg size={size}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M19 4v16M14 9l3 3-3 3" /></Svg>;
    case 'undo': return <Svg size={size}><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></Svg>;
    case 'redo': return <Svg size={size}><path d="m15 14 5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h3" /></Svg>;
    case 'tick': return <Svg size={size}><path d="m5 12 5 5 9-10" /></Svg>;
    case 'warning': return <Svg size={size}><path d="M12 3 2 21h20Z" /><path d="M12 10v5M12 18h.01" /></Svg>;
    case 'saved': return <Svg size={size}><path d="M5 4h11l3 3v13H5Z" /><path d="m9 13 2 2 4-4" /></Svg>;
    case 'up': return <Svg size={size}><path d="m6 15 6-6 6 6" /></Svg>;
    case 'down': return <Svg size={size}><path d="m6 9 6 6 6-6" /></Svg>;
    case 'folder': return <Svg size={size}><path d="M3 6h6l2 2h10v11H3z" /></Svg>;
    case 'account': return <Svg size={size}><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></Svg>;
    case 'appearance': return <Svg size={size}><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor" stroke="none" /></Svg>;
    case 'keyboard': return <Svg size={size}><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" /></Svg>;
    case 'devices': return <Svg size={size}><rect x="3" y="8" width="18" height="10" rx="5" /><path d="M8 11v4M6 13h4M15.5 12h.01M17.5 14h.01" /></Svg>;
    case 'plug': return <Svg size={size}><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0ZM12 17v4" /></Svg>;
    case 'autoCorrect': return <Svg size={size}><path d="M3 17 7 5l4 12M4.5 13h5" /><path d="m13 15 3 3 6-7" /></Svg>;
    case 'search': return <Svg size={size}><circle cx="11" cy="11" r="6" /><path d="m20 20-4.5-4.5" /></Svg>;
    case 'reset': return <Svg size={size}><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v5h5" /></Svg>;
    case 'language': return <Svg size={size}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></Svg>;
    case 'about': return <Svg size={size}><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5h.01" /></Svg>;
    case 'signIn': return <Svg size={size}><path d="M14 4h5v16h-5M4 12h11M11 8l4 4-4 4" /></Svg>;
    case 'signOut': return <Svg size={size}><path d="M10 4H5v16h5M9 12h11M16 8l4 4-4 4" /></Svg>;
    case 'next': return <Svg size={size}><path d="m9 5 7 7-7 7" /></Svg>;
    default: return null;
  }
}

/** The InFlight kite, in the accent colour. */
export function Kite({ size = 32 }: { size?: number }) {
  return (
    <svg viewBox="0 -90 144 92" width={size} height={Math.round((size * 92) / 144)} aria-hidden="true" focusable="false">
      <path fill="var(--brand-accent)" d="M71.8,-87.9 C75.8,-87.9 79.6,-86 82.1,-82.8 C102.6,-55.2 123.1,-27.6 143.6,0 C121,-13.8 91.5,-27.5 71.8,-37.4 C52.1,-27.5 22.6,-13.8 0,0 C20.5,-27.6 41,-55.2 61.5,-82.8 C63.9,-86 67.8,-87.9 71.8,-87.9Z" />
    </svg>
  );
}
