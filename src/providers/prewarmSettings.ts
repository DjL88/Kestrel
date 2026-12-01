/**
 * Pre-warm (src/core/prewarmPlan.ts): the Settings switch, remembered on this device (on unless switched off), and what
 * the platform says about power. A phone or tablet is "touch first, no hover"; its battery comes from the Battery Status
 * API where the browser has it (Chromium, the Android app's WebView); where it does not, the battery is unknown and a
 * phone pre-warms nothing (prewarmLimit).
 */
export const PREWARM_KEY = 'inflight.v3.prewarm.v1';

type Store = Pick<Storage, 'getItem' | 'setItem'> | null | undefined;
const defaultStore = (): Store => (typeof localStorage === 'undefined' ? null : localStorage);
const listeners = new Set<() => void>();

export function readPrewarmEnabled(storage: Store = defaultStore()): boolean {
  try { return storage?.getItem(PREWARM_KEY) !== 'off'; } catch { return true; }
}

export function savePrewarmEnabled(on: boolean, storage: Store = defaultStore()): boolean {
  try { storage?.setItem(PREWARM_KEY, on ? 'on' : 'off'); } catch { /* not remembered */ }
  for (const fn of listeners) { try { fn(); } catch { /* a listener's own error */ } }
  return readPrewarmEnabled(storage);
}

/** Called when the switch or the battery changes. */
export function onPrewarmChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isPhoneOrTablet(): boolean {
  try { return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(hover: hover)').matches; } catch { return false; }
}

interface BatteryLike { charging: boolean; level: number; addEventListener(type: string, fn: () => void): void }
let battery: { charging: boolean; level: number } | null = null;
let asked = false;

/** The battery as last reported (null until known, and where the platform does not say). Starts listening once. */
export function batteryNow(): { charging: boolean; level: number } | null {
  if (!asked) {
    asked = true;
    try {
      const get = (typeof navigator !== 'undefined' ? (navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }).getBattery : undefined);
      if (get) {
        void get.call(navigator).then((b) => {
          const read = () => { battery = { charging: b.charging, level: b.level }; for (const fn of listeners) { try { fn(); } catch { /* ignore */ } } };
          read();
          b.addEventListener('chargingchange', read);
          b.addEventListener('levelchange', read);
        }, () => undefined);
      }
    } catch { /* unknown */ }
  }
  return battery;
}
