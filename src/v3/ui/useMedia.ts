import { useSyncExternalStore } from 'react';

/** Whether a media query matches now; follows changes (system theme, reduced motion, phone width). */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => {};
      const list = window.matchMedia(query);
      list.addEventListener('change', listener);
      return () => list.removeEventListener('change', listener);
    },
    () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false),
    () => false,
  );
}

/** V2's theme names: dark by default, light only when the system asks for it. */
export function useTheme(): 'dark' | 'light' {
  return useMedia('(prefers-color-scheme: light)') ? 'light' : 'dark';
}

export const useReducedMotion = () => useMedia('(prefers-reduced-motion: reduce)');
