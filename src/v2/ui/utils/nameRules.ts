import { useEffect, useState } from 'react';
import { friendlyCamera, friendlyLens, rulesInUse, type NameRule } from '../../../core/autoCorrectNames';
import { rawCameraLabel } from '../../../core/nameLibrary';
import type { OverlayWordOptions } from '../../../core/overlayRows';
import { keptNameList, SHARED_NAMES_EVENT, SHARED_NAMES_KEY, SEEN_NAMES_KEY } from '../../../providers/sharedNameList';

/**
 * The camera and lens name rules in use on this device: InFlight's built-in rules with the person's choices, the shared
 * list last downloaded (src/providers/sharedNameList.ts), and their own renames (Settings › Auto Correct). Kept in
 * memory and read again only when they change, because search reads a name for every photo on every key press.
 * The person's own renames and switches are kept on this device only and never sent anywhere.
 */
export const NAME_RULES_KEY = 'inflight.v2.nameRules';
export const NAME_RULES_EVENT = 'inflight:name-rules';

export interface SavedNameRules {
  yours?: NameRule[];
  builtinOff?: string[];
  /** Where the tidy names are used. `cards`: info cards, captions and overlays (on unless switched off). */
  apply?: { cards?: boolean };
}

let cache: NameRule[] | null = null;

const store = (): Storage | null => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } };

export function readSavedNameRules(): SavedNameRules {
  try {
    const value = JSON.parse(store()?.getItem(NAME_RULES_KEY) ?? '{}') as SavedNameRules;
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

export function nameRules(): NameRule[] {
  if (!cache) cache = rulesInUse(readSavedNameRules(), keptNameList()?.names ?? []);
  return cache;
}

/** Saves the person's rules and tells every view to show the new names. */
export function saveNameRules(saved: SavedNameRules): void {
  try { store()?.setItem(NAME_RULES_KEY, JSON.stringify(saved)); } catch { /* not kept: the names still change for now */ }
  cache = rulesInUse(saved, keptNameList()?.names ?? []);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(NAME_RULES_EVENT));
}

/** Are the tidy names used on info cards, captions and overlays? On unless the person switched it off. */
export const namesOnCards = () => readSavedNameRules().apply?.cards !== false;

if (typeof window !== 'undefined') {
  // Another window of InFlight changed them, or a newer shared list arrived.
  window.addEventListener('storage', (event) => {
    if (event.key === NAME_RULES_KEY || event.key === SHARED_NAMES_KEY || event.key === SEEN_NAMES_KEY) { cache = null; window.dispatchEvent(new Event(NAME_RULES_EVENT)); }
  });
  window.addEventListener(SHARED_NAMES_EVENT, () => { cache = null; window.dispatchEvent(new Event(NAME_RULES_EVENT)); });
}

export const cameraName = (raw: string | undefined) => friendlyCamera(raw, nameRules());
export const lensName = (raw: string | undefined) => friendlyLens(raw, nameRules());

/** The camera as shown on an info card: tidied, or exactly as the file writes it when the person switched that off. */
export function shownCamera(make: string | undefined, model: string | undefined): string {
  const raw = rawCameraLabel(make, model);
  return namesOnCards() ? cameraName(raw) || raw : raw;
}

/** The lens as shown on an info card (see shownCamera). */
export function shownLens(lens: string | undefined): string {
  const raw = (lens ?? '').replace(/\s+/g, ' ').trim();
  return namesOnCards() ? lensName(raw) || raw : raw;
}

/** The name options for overlay rows and captions (src/core/overlayRows.ts): the rules in use, or the raw names. */
export function nameWordOptions(): Pick<OverlayWordOptions, 'rules' | 'rawNames'> {
  return { rules: nameRules(), rawNames: !namesOnCards() };
}

/** Re-renders the caller when the name rules change (Settings › Auto Correct), so names update where they show. */
export function useNameRulesVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((n) => n + 1);
    window.addEventListener(NAME_RULES_EVENT, bump);
    return () => window.removeEventListener(NAME_RULES_EVENT, bump);
  }, []);
  return version;
}
