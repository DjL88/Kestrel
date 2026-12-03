import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { V3_COMMANDS, type V3CommandId } from '../v3/ui/input/commands';
import {
  installV3MenuBridge, NATIVE_MENU_IDS, setV3MenuState, V3_MENU_IDS, v3CommandsForMenu, v3MenuEnabled, v3MenuItem,
  type V3MenuCommandDetail,
} from './v3MenuBridge';

/** A stand-in for Tauri's `listen`: keeps the handler so a test can send a native menu choice. */
function fakeMenu() {
  const handlers = new Map<string, (event: { payload: string }) => void>();
  let stopped = 0;
  const listen = async (name: string, handler: (event: { payload: string }) => void) => {
    handlers.set(name, handler);
    return () => { stopped += 1; handlers.delete(name); };
  };
  return { listen, send: (id: string) => handlers.get('menu')?.({ payload: id }), stopped: () => stopped, listening: () => handlers.has('menu') };
}

/** Every custom item and submenu id in the desktop menu bar, read from its source. */
function rustMenuIds(): string[] {
  const source = readFileSync(new URL('../../src-tauri/src/app_menu.rs', import.meta.url), 'utf8');
  const items = [...source.matchAll(/\bitem\(app, "([a-z0-9-]+)"/g)].map((m) => m[1]);
  const submenus = [...source.matchAll(/with_id_and_items\(app, "([a-z0-9-]+)"/g)].map((m) => m[1]);
  return [...items, ...submenus];
}

test('every item in the desktop menu bar does something: the app runs it, or the desktop app opens its link', () => {
  const ids = rustMenuIds();
  assert.ok(ids.length > 30, `read the menu (${ids.length} ids)`);
  // No id twice, except Settings… (in the app menu on a Mac, heading the Settings menu elsewhere).
  const twice = ids.filter((id, at) => ids.indexOf(id) !== at);
  assert.deepEqual(twice, ['settings-open']);
  const native = new Set<string>(NATIVE_MENU_IDS);
  for (const id of ids) assert.ok(native.has(id) || v3MenuItem(id), `${id} is handled`);
  // …and nothing is mapped that the menu no longer has (V2's XMP, backup and Lightroom items are gone).
  for (const id of V3_MENU_IDS) assert.ok(ids.includes(id), `${id} is in the menu bar`);
  for (const gone of ['xmp-save', 'xmp-read', 'lightroom-read', 'backup-now', 'backup-file', 'removed-photos', 'export-again', 'open-export']) {
    assert.equal(ids.includes(gone), false, `${gone} is not offered`);
  }
  // Every command named is a real command.
  const known = new Set(V3_COMMANDS.map((command) => command.id));
  for (const id of V3_MENU_IDS) for (const command of v3CommandsForMenu(id) ?? []) assert.ok(known.has(command), `${command}`);
});

test('the menu bar uses each platform\'s standard shortcuts and no single letters (they belong to typing)', () => {
  const source = readFileSync(new URL('../../src-tauri/src/app_menu.rs', import.meta.url), 'utf8');
  const accel = (id: string) => source.match(new RegExp(`item\\(app, "${id}", "[^"]*", (?:Some\\("([^"]+)"\\)|None)`))?.[1] ?? null;
  assert.equal(accel('add'), 'CmdOrCtrl+O');
  assert.equal(accel('export'), 'CmdOrCtrl+E');
  assert.equal(accel('photo-undo'), 'CmdOrCtrl+Z');
  assert.equal(accel('photo-redo'), 'CmdOrCtrl+Shift+Z');
  assert.equal(accel('photos-select-all'), 'CmdOrCtrl+A');
  assert.equal(accel('edit-copy-adjustments'), 'CmdOrCtrl+Shift+C');
  assert.equal(accel('edit-paste-adjustments'), 'CmdOrCtrl+Shift+V');
  for (const [, key] of source.matchAll(/Some\("([^"]+)"\)/g)) {
    if (!/^(CmdOrCtrl|Ctrl|Cmd)\+/.test(key)) continue;
    assert.match(key, /^(CmdOrCtrl|Ctrl|Cmd)\+(Shift\+)?[A-Za-z]+$/, `${key} has a modifier`);
  }
  // Users see "InFlight", never a version name.
  assert.doesNotMatch(source.replace(/^\s*\/\/.*$/gm, ''), /"[^"]*\bV[23]\b[^"]*"/);
});

test('a menu choice is sent to the app as its own commands, not as a key', async () => {
  const menu = fakeMenu();
  const pressed: V3MenuCommandDetail[] = [];
  const stop = await installV3MenuBridge({ listen: menu.listen, run: (detail) => pressed.push(detail), invoke: async () => {} });
  assert.equal(menu.listening(), true, 'listens for the "menu" event');

  for (const id of ['photo-keep', 'photo-undo', 'export', 'view-grid', 'settings-open', 'help-shortcuts', 'add', 'add-folder', 'photo-rate-3', 'settings-ai'])
    menu.send(id);
  assert.deepEqual(pressed.map((detail) => detail.ids), [
    ['photo.keep'], ['edit.undo'],
    // As the keys do: on Share, Export saves the files and G in Edit opens the picks grid; elsewhere they change place.
    ['share.save', 'place.share'], ['view.picks', 'place.choose'],
    ['app.settings'], ['help.keys'], ['file.open'], ['file.openFolder'], ['photo.rate3'], ['app.ownAi'],
  ]);
  // Undo also acts on the typing when a text field has the focus.
  assert.equal(pressed[1].text, 'undo');

  // Links (opened by the desktop app) and unknown ids are ignored quietly.
  menu.send('help-website');
  menu.send('not-a-menu-item');
  menu.send('toString');
  assert.equal(pressed.length, 10);

  stop();
  assert.equal(menu.stopped(), 1);
  menu.send('photo-keep');
  assert.equal(pressed.length, 10, 'nothing after the bridge is stopped');
});

test('the menu greys out what the screen cannot do, sending only what changed', async () => {
  const calls: [string, boolean][][] = [];
  const stop = await installV3MenuBridge({ listen: fakeMenu().listen, run: () => {}, invoke: async (_cmd, args) => { calls.push((args as { items: [string, boolean][] }).items); } });
  // Before the app has drawn, every item is on.
  assert.equal(calls.length, 1);
  assert.ok(calls[0].every(([, on]) => on));

  // Choose on screen: decisions, stars and selection run; Edit's items do not.
  const choose = new Set<V3CommandId>(['photo.keep', 'photo.setAside', 'photo.undecided', 'photo.rate0', 'photo.rate5', 'photos.selectAll', 'photos.selectNone', 'view.loupe']);
  setV3MenuState(v3MenuEnabled((id) => choose.has(id)));
  const off = new Map(calls[1]);
  assert.equal(off.get('edit-copy-adjustments'), false);
  assert.equal(off.get('photo-compare'), false);
  assert.equal(off.has('photo-keep'), false, 'unchanged items are not sent again');
  // Undo, Redo and Select all stay on: a text field can always use them.
  assert.equal(off.has('photo-undo'), false);

  setV3MenuState(v3MenuEnabled((id) => choose.has(id)));
  assert.equal(calls.length, 2, 'nothing sent when nothing changed');
  stop();

  // After the bridge stops (a browser tab), the state is kept but nothing is sent.
  setV3MenuState(v3MenuEnabled());
  assert.equal(calls.length, 2);
});

test('a slow initial native update cannot leave the menu behind the current screen', async () => {
  const applied = new Map<string, boolean>();
  const calls: [string, boolean][][] = [];
  let finishFirst!: () => void;
  const firstApplied = new Promise<void>((resolve) => { finishFirst = resolve; });
  setV3MenuState(v3MenuEnabled());
  const stop = await installV3MenuBridge({ listen: fakeMenu().listen, run: () => {}, invoke: async (_cmd, args) => {
    const items = (args as { items: [string, boolean][] }).items;
    calls.push(items);
    if (calls.length === 1) await firstApplied;
    for (const [id, enabled] of items) applied.set(id, enabled);
  } });
  try {
    // The empty library is drawn while the native menu still has its first update in flight.
    setV3MenuState(v3MenuEnabled((id) => id === 'file.open' || id === 'place.share' || id === 'photo.keep' || id === 'help.keys'));
    setV3MenuState(v3MenuEnabled((id) => id === 'file.open' || id === 'place.share' || id === 'help.keys'));
    finishFirst();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(applied.get('add'), true);
    assert.equal(applied.get('export'), true);
    assert.equal(applied.get('help-shortcuts'), true);
    assert.equal(applied.get('photo-keep'), false, 'the older all-enabled state must not overwrite the empty library');
    assert.equal(applied.get('filmstrip'), false);
    assert.equal(calls.length, 2, 'send the latest state once, not each intermediate screen');
  } finally {
    finishFirst();
    stop();
    setV3MenuState(v3MenuEnabled());
  }
});

test('an older desktop build without menu_set_enabled still gets the bridge', async () => {
  const menu = fakeMenu();
  const pressed: V3MenuCommandDetail[] = [];
  const stop = await installV3MenuBridge({ listen: menu.listen, run: (detail) => pressed.push(detail), invoke: async () => { throw new Error('unknown command'); } });
  menu.send('photo-reject');
  assert.deepEqual(pressed.map((detail) => detail.ids), [['photo.setAside']]);
  stop();
});

test('in a browser tab (no desktop bridge) nothing is installed', async () => {
  const stop = await installV3MenuBridge();
  stop();
});

test('menu items map onto the app\'s commands', () => {
  assert.deepEqual(v3CommandsForMenu('photo-redo'), ['edit.redo']);
  assert.deepEqual(v3CommandsForMenu('photo-unreview'), ['photo.undecided']);
  assert.deepEqual(v3CommandsForMenu('back-to-projects'), ['place.add']);
  assert.deepEqual(v3CommandsForMenu('macro-pad'), ['app.controls']);
  assert.deepEqual(v3CommandsForMenu('settings-storage'), ['app.storage']);
  // Help › Build information… opens Settings › About (Credits, Licences, the build).
  assert.deepEqual(v3CommandsForMenu('help-build'), ['app.about']);
  assert.equal(v3MenuItem('photos-select-all')?.text, 'selectAll');
  assert.equal(v3CommandsForMenu('backup-now'), null);
  assert.equal(v3CommandsForMenu('toString'), null);
  // No menu-only command takes a key: typing never changes meaning.
  for (const id of V3_MENU_IDS) for (const command of v3CommandsForMenu(id) ?? []) {
    if (command.startsWith('photo.rate') || command.startsWith('photos.') || ['edit.copyEdit', 'edit.pasteEdit', 'edit.reset', 'view.compare', 'view.loupe', 'view.filmstrip', 'view.fullScreen', 'file.openFolder', 'app.ownAi', 'app.storage', 'app.controls'].includes(command)) {
      assert.deepEqual(V3_COMMANDS.find((c) => c.id === command)?.chords, [], command);
    }
  }
});
