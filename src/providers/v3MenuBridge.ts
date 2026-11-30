import { isDesktopApp } from './desktopShell';

/**
 * The native desktop menu (src-tauri/src/app_menu.rs, sent to the page as the "menu" event) for InFlight V3. V3 imports
 * nothing from Tauri: this adapter listens and turns each choice V3 can honour into the key V3 already understands
 * (src/v3/ui/input/commands.ts), so the menu and its accelerators (Cmd+O, Cmd+E, Cmd+,), which the menu takes before the
 * page sees the key, work in V3 as well. Every other choice is ignored quietly and greyed out where V2 controls it.
 * Does nothing in a browser tab.
 */
export interface V3MenuKey { key: string; code: string; mod?: boolean; shift?: boolean }

const MOD_COMMA: V3MenuKey = { key: ',', code: 'Comma', mod: true };

const V3_MENU: Record<string, V3MenuKey> = {
  add: { key: 'o', code: 'KeyO', mod: true },
  // Share, or on Share: save the files (Mod+E).
  export: { key: 'e', code: 'KeyE', mod: true },
  'photo-keep': { key: 'p', code: 'KeyP' },
  'photo-reject': { key: 'x', code: 'KeyX' },
  'photo-unreview': { key: 'u', code: 'KeyU' },
  'photo-undo': { key: 'z', code: 'KeyZ', mod: true },
  'photo-redo': { key: 'Z', code: 'KeyZ', mod: true, shift: true },
  'view-grid': { key: 'g', code: 'KeyG' },
  'help-shortcuts': { key: '?', code: 'Slash', shift: true },
  'settings-open': MOD_COMMA,
  appearance: MOD_COMMA,
  'macro-pad': MOD_COMMA,
};

export function v3KeyForMenu(id: string): V3MenuKey | null {
  return Object.prototype.hasOwnProperty.call(V3_MENU, id) ? V3_MENU[id] : null;
}

/**
 * The items V2 greys in and out (src/v2/ui/commands/menuState.ts; the test keeps this list the same). V2 sets them all
 * again when it opens, so V3 may change them; items V2 never changes (Settings, Help) are left alone.
 */
export const V2_MENU_STATE_IDS = [
  'export', 'export-again', 'open-export', 'xmp-save', 'xmp-read', 'lightroom-read', 'backup-now', 'backup-file', 'removed-photos',
  'back-to-projects', 'photos-select-all', 'photos-deselect-all', 'edit-copy-adjustments', 'edit-paste-adjustments', 'reset-photo',
  'photo-keep', 'photo-reject', 'photo-unreview', 'photo-rate', 'photo-compare', 'photo-undo', 'photo-redo',
  'view-grid', 'view-loupe', 'filmstrip', 'view-fullscreen', 'help-shortcuts',
] as const;

/** On where V3 honours the item, greyed out where it does not. */
export function v3MenuEnabled(): [string, boolean][] {
  return V2_MENU_STATE_IDS.map((id) => [id, v3KeyForMenu(id) !== null]);
}

/** The key as KeyboardEvent options. Mod is Cmd on a Mac and Ctrl elsewhere, as V3 reads it. */
export function v3MenuKeyEvent(key: V3MenuKey, isMac: boolean): KeyboardEventInit {
  return {
    key: key.key, code: key.code,
    metaKey: Boolean(key.mod) && isMac, ctrlKey: Boolean(key.mod) && !isMac, shiftKey: Boolean(key.shift),
    bubbles: true, cancelable: true,
  };
}

type Unlisten = () => void;
export interface V3MenuBridgeOptions {
  isMac?: boolean;
  listen?: (event: string, handler: (event: { payload: string }) => void) => Promise<Unlisten>;
  invoke?: (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
  press?: (key: V3MenuKey) => void;
}

/** Starts the bridge; resolves to its stop function. In a browser tab (no desktop bridge) it installs nothing. */
export async function installV3MenuBridge(options: V3MenuBridgeOptions = {}): Promise<Unlisten> {
  if (!options.listen && !isDesktopApp()) return () => {};
  const isMac = options.isMac ?? false;
  const listen = options.listen ?? (async (event, handler) => (await import('@tauri-apps/api/event')).listen<string>(event, handler));
  const invoke = options.invoke ?? (async (cmd, args) => (await import('@tauri-apps/api/core')).invoke(cmd, args));
  // The focused element hears the key, as a real key press would (so a text field keeps its own letters).
  const press = options.press ?? ((key: V3MenuKey) => {
    const target = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
    target.dispatchEvent(new KeyboardEvent('keydown', v3MenuKeyEvent(key, isMac)));
    target.dispatchEvent(new KeyboardEvent('keyup', v3MenuKeyEvent(key, isMac)));
  });

  // An older desktop build without menu_set_enabled leaves every item as it was.
  await invoke('menu_set_enabled', { items: v3MenuEnabled() }).catch(() => {});
  return listen('menu', ({ payload }) => {
    const key = v3KeyForMenu(payload);
    if (key) press(key);
  });
}
