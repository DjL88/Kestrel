import type { V3CommandId } from '../v3/ui/input/commands';
import { isDesktopApp } from './desktopShell';

/**
 * The native desktop menu (src-tauri/src/app_menu.rs, sent to the page as the "menu" event) for InFlight. The app
 * imports nothing from Tauri: this adapter listens and turns each choice into the app's own commands
 * (src/v3/ui/input/commands.ts), sent as a window event that the shell runs as it runs a pad button
 * (src/v3/ui/input/useShellInput.ts). A menu choice is not typing, so it works whatever has the focus (a slider just
 * dragged included), except Undo, Redo and Select all, which act on the text when the focus is in a text field.
 *
 * Every custom item in the menu bar is listed here (a test reads app_menu.rs, so a new item cannot be left doing
 * nothing). Items are greyed out, never hidden: the shell says which of their commands the place on screen can run
 * (`setV3MenuState`) and only the changes are sent to the menu. Does nothing in a browser tab.
 */

/** The window event the shell listens for. Its detail lists the commands; the first one the place can run is run. */
export const V3_MENU_COMMAND = 'kestrel:v3-menu-command';
/** What a menu item does in a text field instead of its commands (the system's own text editing). */
export type MenuTextAction = 'undo' | 'redo' | 'selectAll';
export interface V3MenuCommandDetail { ids: readonly V3CommandId[]; text?: MenuTextAction }

interface MenuItem { ids: readonly V3CommandId[]; text?: MenuTextAction }

const SETTINGS: MenuItem = { ids: ['app.settings'] };

/** Each custom menu item as the app's commands, in the order the keys resolve them (the place's own first). */
const V3_MENU: Record<string, MenuItem> = {
  // File
  add: { ids: ['file.open'] },
  'add-folder': { ids: ['file.openFolder'] },
  // On Share, Export saves the files (Mod+E there); elsewhere it goes to Share.
  export: { ids: ['share.save', 'place.share'] },
  // Projects are on Add's home.
  'back-to-projects': { ids: ['place.add'] },
  // Edit: Undo and Redo undo photo changes (one step each), or the typing in a text field.
  'photo-undo': { ids: ['edit.undo'], text: 'undo' },
  'photo-redo': { ids: ['edit.redo'], text: 'redo' },
  'photos-select-all': { ids: ['photos.selectAll'], text: 'selectAll' },
  'photos-deselect-all': { ids: ['photos.selectNone'] },
  'edit-copy-adjustments': { ids: ['edit.copyEdit'] },
  'edit-paste-adjustments': { ids: ['edit.pasteEdit'] },
  'reset-photo': { ids: ['edit.reset'] },
  // Photo
  'photo-keep': { ids: ['photo.keep'] },
  'photo-reject': { ids: ['photo.setAside'] },
  'photo-unreview': { ids: ['photo.undecided'] },
  'photo-rate': { ids: ['photo.rate0', 'photo.rate1', 'photo.rate2', 'photo.rate3', 'photo.rate4', 'photo.rate5'] },
  'photo-rate-0': { ids: ['photo.rate0'] },
  'photo-rate-1': { ids: ['photo.rate1'] },
  'photo-rate-2': { ids: ['photo.rate2'] },
  'photo-rate-3': { ids: ['photo.rate3'] },
  'photo-rate-4': { ids: ['photo.rate4'] },
  'photo-rate-5': { ids: ['photo.rate5'] },
  'photo-compare': { ids: ['view.compare'] },
  // View: in Edit, the picks grid (G there); elsewhere Choose.
  'view-grid': { ids: ['view.picks', 'place.choose'] },
  'view-loupe': { ids: ['view.loupe'] },
  filmstrip: { ids: ['view.filmstrip'] },
  'view-zoom-in': { ids: ['view.zoomIn'] },
  'view-zoom-out': { ids: ['view.zoomOut'] },
  'view-zoom': { ids: ['view.zoom'] },
  'view-fullscreen': { ids: ['view.fullScreen'] },
  // Settings
  'settings-open': SETTINGS,
  appearance: SETTINGS,
  'settings-ai': { ids: ['app.ownAi'] },
  'settings-storage': { ids: ['app.storage'] },
  'macro-pad': { ids: ['app.controls'] },
  // Help (the website, Privacy and Terms links are opened by the desktop app itself, in the system browser).
  'help-shortcuts': { ids: ['help.keys'] },
  // Help › Build information… opens Settings at About (Credits, Licences and the build).
  'help-build': { ids: ['app.about'] },
};

/** Items the desktop app answers itself (links to the public site); the page never hears them. */
export const NATIVE_MENU_IDS = ['help-website', 'help-privacy', 'help-terms'] as const;

/** Every custom item and submenu the page looks after. */
export const V3_MENU_IDS: readonly string[] = Object.keys(V3_MENU);

const own = (id: string) => Object.prototype.hasOwnProperty.call(V3_MENU, id);

export function v3MenuItem(id: string): V3MenuCommandDetail | null {
  return own(id) ? V3_MENU[id] : null;
}

export function v3CommandsForMenu(id: string): readonly V3CommandId[] | null {
  return own(id) ? V3_MENU[id].ids : null;
}

/**
 * On where the place on screen can run one of the item's commands, greyed out where it cannot. Undo, Redo and Select
 * all stay on: a text field can always use them. Without `canRun` (before the app has drawn), every item is on.
 */
export function v3MenuEnabled(canRun: (id: V3CommandId) => boolean = () => true): [string, boolean][] {
  return V3_MENU_IDS.map((id) => [id, Boolean(V3_MENU[id].text) || V3_MENU[id].ids.some(canRun)]);
}

type Unlisten = () => void;
type SendState = (items: [string, boolean][]) => Promise<unknown>;

/** What the menu shows now (as last sent), what the app wants it to show, and how to send it (desktop app only). */
let sendState: SendState | null = null;
let sending = false;
const shown = new Map<string, boolean>();
let wanted: [string, boolean][] = v3MenuEnabled();

function flush() {
  if (!sendState || sending) return;
  const changed = wanted.filter(([id, on]) => shown.get(id) !== on);
  if (changed.length === 0) return;
  for (const [id, on] of changed) shown.set(id, on);
  // Wait for the native menu to apply this update before sending another. A slow first update
  // could otherwise arrive after a newer change and re-enable items on the wrong screen.
  sending = true;
  void sendState(changed)
    .catch(() => {}) // An older desktop build without this command leaves the menu as it was.
    .finally(() => {
      sending = false;
      flush();
    });
}

/** The shell says which items can act now; only the ones that changed reach the menu. Does nothing in a browser. */
export function setV3MenuState(items: [string, boolean][]): void {
  wanted = items;
  flush();
}

export interface V3MenuBridgeOptions {
  listen?: (event: string, handler: (event: { payload: string }) => void) => Promise<Unlisten>;
  invoke?: (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
  run?: (detail: V3MenuCommandDetail) => void;
}

/** Starts the bridge; resolves to its stop function. In a browser tab (no desktop bridge) it installs nothing. */
export async function installV3MenuBridge(options: V3MenuBridgeOptions = {}): Promise<Unlisten> {
  if (!options.listen && !isDesktopApp()) return () => {};
  const listen = options.listen ?? (async (event, handler) => (await import('@tauri-apps/api/event')).listen<string>(event, handler));
  const invoke = options.invoke ?? (async (cmd, args) => (await import('@tauri-apps/api/core')).invoke(cmd, args));
  const run = options.run ?? ((detail: V3MenuCommandDetail) => {
    window.dispatchEvent(new CustomEvent<V3MenuCommandDetail>(V3_MENU_COMMAND, { detail }));
  });

  const send: SendState = (items) => invoke('menu_set_enabled', { items });
  sendState = send;
  shown.clear();
  flush();
  const unlisten = await listen('menu', ({ payload }) => {
    const item = v3MenuItem(payload);
    if (item) run(item);
  });
  return () => {
    if (sendState === send) sendState = null;
    unlisten();
  };
}
