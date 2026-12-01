/**
 * Small line icons for V3. Every icon sits beside a word (never colour or an icon alone), so they are hidden from
 * screen readers.
 */
import { useId, type ReactNode } from 'react';

/**
 * One size per role, so icons look the same everywhere and never change with the window (owner, 1 Dec): 14 px inside
 * small badges and ticks, 18 px in every button, row and menu; larger sizes are kept only for illustrations.
 */
export function iconSize(size: number | undefined): number {
  if (size === undefined) return 18;
  if (size <= 14) return 14;
  if (size <= 24) return 18;
  return size;
}

function Svg({ children, size }: { children: ReactNode; size?: number }) {
  const px = iconSize(size);
  return (
    <svg width={px} height={px} className="v3-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export type IconName =
  | 'best' | 'good' | 'review' | 'waiting' | 'keep' | 'reject' | 'burst' | 'pick' | 'star' | 'starFilled'
  | 'add' | 'folder' | 'tick' | 'warning' | 'left' | 'right' | 'undo' | 'redo' | 'reset' | 'export' | 'mask' | 'eye' | 'sensor'
  | 'zoomIn' | 'zoomOut' | 'fit' | 'drop' | 'choose' | 'edit' | 'shield' | 'restart' | 'shapes'
  | 'compare' | 'copy' | 'eyeOff' | 'more' | 'formats' | 'selectPhotos' | 'minus' | 'grid' | 'focusMode' | 'expand' | 'collapse' | 'unsure'
  | 'modeSolo' | 'modeCopilot' | 'modeAutopilot';

/**
 * V2's Solo, Co-pilot and Auto-pilot drawings (public/v2-icons/mode-*.svg, the Flight mode picker), drawn inline so they
 * never wait on a file: one aircraft, empty for editing by hand, half filled for Auto on one photo while you decide,
 * filled for Auto editing every pick. Always beside their words; the fill is a shape cue, never colour.
 */
const PLANE = 'M12.0,6.4 C12.6,6.4 13.1,6.7 13.4,7.2 C16.3,11.0 19.2,14.9 22.1,18.8 C18.9,16.8 14.8,14.9 12.0,13.5 C9.2,14.9 5.1,16.8 1.9,18.8 C4.8,14.9 7.7,11.0 10.6,7.2 C10.9,6.7 11.4,6.4 12.0,6.4 Z';
function ModeIcon({ fill, size = 16 }: { fill: 'none' | 'half' | 'full'; size?: number }) {
  const left = `v3-mode-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-icon={`mode-${fill}`}>
      {fill === 'half' && <>
        <defs><clipPath id={left}><rect x="0" y="0" width="12" height="24" /></clipPath></defs>
        <path d={PLANE} fill="currentColor" clipPath={`url(#${left})`} />
      </>}
      <path d={PLANE} fill={fill === 'full' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" />
    </svg>
  );
}

export function Icon({ name, size }: { name: IconName; size?: number }) {
  switch (name) {
    // An outlined question mark: a suggestion that is not certain (never colour alone; always beside the words).
    case 'modeSolo': return <ModeIcon fill="none" size={size} />;
    case 'modeCopilot': return <ModeIcon fill="half" size={size} />;
    case 'modeAutopilot': return <ModeIcon fill="full" size={size} />;
    case 'unsure': return <Svg size={size}><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7" /><path d="M12 17h.01" /></Svg>;
    case 'best': return <Svg size={size}><circle cx="12" cy="9" r="6" /><path d="M8.5 14 7 22l5-3 5 3-1.5-8" /></Svg>;
    case 'good': return <Svg size={size}><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></Svg>;
    case 'review': return <Svg size={size}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></Svg>;
    case 'waiting': return <Svg size={size}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Svg>;
    case 'keep': return <Svg size={size}><path d="M5 3h14v18l-7-4-7 4Z" /></Svg>;
    case 'reject': return <Svg size={size}><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></Svg>;
    case 'burst': return <Svg size={size}><rect x="7" y="7" width="13" height="13" rx="2" /><path d="M4 16V6a2 2 0 0 1 2-2h10" /></Svg>;
    // Edit's canvas bar and menus (V3's one icon set: inline line drawings, never files that might not load).
    case 'compare': return <Svg size={size}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M12 3v18" /></Svg>;
    case 'copy': return <Svg size={size}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></Svg>;
    case 'eyeOff': return <Svg size={size}><path d="M9.9 9.9a3 3 0 1 0 4.2 4.2" /><path d="M10.7 5.1A10.4 10.4 0 0 1 12 5c7 0 10 7 10 7a13.2 13.2 0 0 1-1.7 2.7" /><path d="M6.6 6.6A13.5 13.5 0 0 0 2 12s3 7 10 7a9.7 9.7 0 0 0 5.4-1.6" /><path d="m2 2 20 20" /></Svg>;
    case 'more': return <Svg size={size}><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></Svg>;
    case 'formats': return <Svg size={size}><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 3v3M5 7h3" /></Svg>;
    case 'selectPhotos': return <Svg size={size}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="m8 12 3 3 5-6" /></Svg>;
    case 'minus': return <Svg size={size}><path d="M5 12h14" /></Svg>;
    case 'grid': return <Svg size={size}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M3 15h18M9 3v18M15 3v18" /></Svg>;
    case 'focusMode': return <Svg size={size}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M15 3v18" /><path d="m8 9 3 3-3 3" /></Svg>;
    case 'expand': return <Svg size={size}><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" /></Svg>;
    case 'collapse': return <Svg size={size}><path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3" /></Svg>;
    case 'shapes': return <Svg size={size}><rect x="3" y="7" width="18" height="10" rx="1" /><rect x="7" y="3" width="10" height="18" rx="1" /></Svg>;
    case 'pick': return <Svg size={size}><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /><circle cx="12" cy="12" r="4" /></Svg>;
    case 'star': return <Svg size={size}><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9Z" /></Svg>;
    case 'starFilled': return <svg width={size ?? 16} height={size ?? 16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9Z" /></svg>;
    case 'add': return <Svg size={size}><path d="M12 5v14M5 12h14" /></Svg>;
    case 'folder': return <Svg size={size}><path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /></Svg>;
    case 'tick': return <Svg size={size}><path d="m5 12 5 5 9-10" /></Svg>;
    case 'warning': return <Svg size={size}><path d="M12 3 2 21h20Z" /><path d="M12 10v5M12 18h.01" /></Svg>;
    case 'left': return <Svg size={size}><path d="m15 5-7 7 7 7" /></Svg>;
    case 'right': return <Svg size={size}><path d="m9 5 7 7-7 7" /></Svg>;
    case 'undo': return <Svg size={size}><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></Svg>;
    case 'redo': return <Svg size={size}><path d="m15 14 5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h3" /></Svg>;
    case 'reset': return <Svg size={size}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></Svg>;
    case 'export': return <Svg size={size}><path d="M12 3v12M7 10l5 5 5-5" /><path d="M5 21h14" /></Svg>;
    case 'mask': return <Svg size={size}><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" /></Svg>;
    case 'eye': return <Svg size={size}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="1" /></Svg>;
    case 'sensor': return <Svg size={size}><rect x="5" y="5" width="14" height="14" rx="2" /><path d="M9 1v4M15 1v4M9 19v4M15 19v4M1 9h4M1 15h4M19 9h4M19 15h4" /></Svg>;
    case 'zoomIn': return <Svg size={size}><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4M11 8v6M8 11h6" /></Svg>;
    case 'zoomOut': return <Svg size={size}><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4M8 11h6" /></Svg>;
    case 'fit': return <Svg size={size}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></Svg>;
    case 'drop': return <Svg size={size}><path d="M12 15V3M7 8l5-5 5 5" /><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" /></Svg>;
    case 'choose': return <Svg size={size}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><path d="m14 17 2 2 4-4" /></Svg>;
    case 'edit': return <Svg size={size}><path d="M6 4v16M12 4v16M18 4v16" /><circle cx="6" cy="9" r="2" /><circle cx="12" cy="15" r="2" /><circle cx="18" cy="8" r="2" /></Svg>;
    case 'shield': return <Svg size={size}><path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6Z" /><path d="m9 12 2 2 4-4" /></Svg>;
    case 'restart': return <Svg size={size}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></Svg>;
    default: return null;
  }
}
