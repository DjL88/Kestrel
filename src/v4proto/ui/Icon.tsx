/** InFlight's line icons: one stroke weight, drawn on a 24 px grid, coloured by the text around them. */
export type IconName = 'library' | 'photo' | 'add' | 'share' | 'jobs' | 'auto' | 'light' | 'colour' | 'crop' | 'details' | 'camera' | 'check' | 'alert' | 'eye' | 'eyeOff';

const PATHS: Record<IconName, string> = {
  library: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  photo: 'M3 6h18v13H3zM3 15l5-5 5 5 3-3 5 5',
  add: 'M12 5v14M5 12h14',
  share: 'M12 15V4M7 9l5-5 5 5M5 14v6h14v-6',
  jobs: 'M5 6h14M5 12h14M5 18h9',
  auto: 'M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',
  light: 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  colour: 'M9 5a5 5 0 1 0 0 10a5 5 0 1 0 0-10M15 5a5 5 0 1 0 0 10a5 5 0 1 0 0-10M12 10a5 5 0 1 0 0 10a5 5 0 1 0 0-10',
  crop: 'M6 2v16h16M2 6h16v16',
  details: 'M4 7h16M4 12h10M4 17h13',
  camera: 'M4 8h4l2-3h4l2 3h4v11H4zM12 10a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7',
  check: 'M5 12l4 4 10-10',
  alert: 'M12 3.5 21.5 20h-19zM12 10v4.5M12 17v.5',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
  eyeOff: 'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6A17 17 0 0 0 2 12s4 7 10 7a9.6 9.6 0 0 0 4.4-1',
};

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg className="if-icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]} /></svg>
  );
}
