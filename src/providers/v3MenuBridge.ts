import type { V3CommandId } from '../v3/ui/input/commands';
import { isDesktopApp } from './desktopShell';

/**
 * The native desktop menu (src-tauri/src/app_menu.rs, sent to the page as the "menu" event) for InFlight V3. V3 imports
 * nothing from Tauri: this adapter listens and turns each choice V3 can honour into V3's own commands
 * (src/v3/ui/input/commands.ts), sent as a window event that V3's shell runs as it runs a pad button
 * (src/v3/ui/input/useShellInput.ts). A menu choice is not typing, so it works whatever has the focus (a slider just
 * dragged included). Every other choice is ignored quietly and greyed out where V2 controls it. Does nothing in a
 * browser tab.
 *
 * Add photos is not bridged: V3 opens its picker with a click on a hidden file input (src/v3/ui/FilePickers.tsx), which
 * the webview may refuse without a click in the window, and a menu event is not one. V3's own Add photos button works.
 */

/** The window event V3's shell listens for. Its detail lists V3's commands; the first one the place can run is run. */
export const V3_MENU_COMMAND = 'kestrel:v3-menu-command';
export interface V3MenuCommandDetail { ids: readonly V3CommandId[] }

const SETTINGS: readonly V3CommandId[] = ['app.settings'];

/** Each menu choice as V3's commands, in the order V3's keys resolve them (resolveV3Command: the place's own first). */
const V3_MENU: Record<string, readonly V3CommandId[]> = {
  // On Share, Export saves the files (Mod+E there); elsewhere it goes to Share.
  export: ['share.save', 'place.share'],
  'photo-keep': ['photo.keep'],
  'photo-reject': ['photo.setAside'],
  'photo-unreview': ['photo.undecided'],
  'photo-undo': ['edit.undo'],
  'photo-redo': ['edit.redo'],
  // In Edit, the picks grid (G there); elsewhere Choose.
  'view-grid': ['view.picks', 'place.choose'],
  'help-shortcuts': ['help.keys'],
  // Help › Build information… opens Settings at About (Credits, Licences and the build), as V2 opens its build details.
  'help-build': ['app.about'],
  'settings-open': SETTINGS,
  appearance: SETTINGS,
  'macro-pad': SETTINGS,
};

export function v3CommandsForMenu(id: string): readonly V3CommandId[] | null {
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
  return V2_MENU_STATE_IDS.map((id) => [id, v3CommandsForMenu(id) !== null]);
}

type Unlisten = () => void;
export interface V3MenuBridgeOptions {
  listen?: (event: string, handler: (event: { payload: string }) => void) => Promise<Unlisten>;
  invoke?: (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
  run?: (ids: readonly V3CommandId[]) => void;
}

/** Starts the bridge; resolves to its stop function. In a browser tab (no desktop bridge) it installs nothing. */
export async function installV3MenuBridge(options: V3MenuBridgeOptions = {}): Promise<Unlisten> {
  if (!options.listen && !isDesktopApp()) return () => {};
  const listen = options.listen ?? (async (event, handler) => (await import('@tauri-apps/api/event')).listen<string>(event, handler));
  const invoke = options.invoke ?? (async (cmd, args) => (await import('@tauri-apps/api/core')).invoke(cmd, args));
  const run = options.run ?? ((ids: readonly V3CommandId[]) => {
    window.dispatchEvent(new CustomEvent<V3MenuCommandDetail>(V3_MENU_COMMAND, { detail: { ids } }));
  });

  // An older desktop build without menu_set_enabled leaves every item as it was.
  await invoke('menu_set_enabled', { items: v3MenuEnabled() }).catch(() => {});
  return listen('menu', ({ payload }) => {
    const ids = v3CommandsForMenu(payload);
    if (ids) run(ids);
  });
}
