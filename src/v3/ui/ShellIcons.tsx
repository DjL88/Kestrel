/**
 * Line icons for the shell (rail, tab bar, top bar, docking). Like `Icons.tsx`, every icon sits beside a word or has a
 * name of its own on its button, so the drawings are hidden from screen readers. The kite is the InFlight mark.
 */
import type { ReactNode } from 'react';

function Svg({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export type ShellIconName =
  | 'add' | 'choose' | 'edit' | 'share' | 'jobs' | 'settings' | 'help' | 'back' | 'close' | 'more' | 'grip'
  | 'dockLeft' | 'dockRight' | 'float' | 'collapse' | 'undo' | 'redo' | 'tick' | 'warning' | 'saved' | 'up' | 'down';

export function ShellIcon({ name, size }: { name: ShellIconName; size?: number }) {
  switch (name) {
    case 'add': return <Svg size={size}><path d="M12 5v14M5 12h14" /></Svg>;
    case 'choose': return <Svg size={size}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></Svg>;
    case 'edit': return <Svg size={size}><path d="M4 20h4L19 9l-4-4L4 16z" /></Svg>;
    case 'share': return <Svg size={size}><rect x="3" y="6" width="8" height="12" rx="1" /><rect x="14" y="4" width="7" height="9" rx="1" /></Svg>;
    case 'jobs': return <Svg size={size}><path d="M4 6h16M4 12h10M4 18h13" /></Svg>;
    case 'settings': return <Svg size={size}><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></Svg>;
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
