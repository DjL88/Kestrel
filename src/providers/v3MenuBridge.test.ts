import assert from 'node:assert/strict';
import test from 'node:test';
import { menuState } from '../v2/ui/commands/menuState';
import type { V3CommandId } from '../v3/ui/input/commands';
import { installV3MenuBridge, V2_MENU_STATE_IDS, v3CommandsForMenu, v3MenuEnabled } from './v3MenuBridge';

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

test('a native menu choice V3 can honour is sent to V3 as its own command, not as a key', async () => {
  const menu = fakeMenu();
  const pressed: (readonly V3CommandId[])[] = [];
  const calls: unknown[] = [];
  const stop = await installV3MenuBridge({
    listen: menu.listen, run: (ids) => pressed.push(ids), invoke: async (cmd, args) => { calls.push([cmd, args]); },
  });
  assert.equal(menu.listening(), true, 'listens for the "menu" event');

  menu.send('photo-keep');
  menu.send('photo-undo');
  menu.send('export');
  menu.send('view-grid');
  menu.send('settings-open');
  menu.send('help-shortcuts');
  assert.deepEqual(pressed, [
    ['photo.keep'], ['edit.undo'],
    // As the keys do: on Share, Export saves the files and G in Edit opens the picks grid; elsewhere they change place.
    ['share.save', 'place.share'], ['view.picks', 'place.choose'],
    ['app.settings'], ['help.keys'],
  ]);

  // V2-only items, unknown ids and Add photos (V3's picker needs a click in the window) are ignored quietly.
  menu.send('xmp-save');
  menu.send('lightroom-read');
  menu.send('not-a-menu-item');
  menu.send('add');
  assert.equal(pressed.length, 6);

  stop();
  assert.equal(menu.stopped(), 1);
  menu.send('photo-keep');
  assert.equal(pressed.length, 6, 'nothing after the bridge is stopped');
});

test('the menu greys out what V3 cannot do and turns on what it can', async () => {
  const calls: { cmd: string; args: { items: [string, boolean][] } }[] = [];
  await installV3MenuBridge({ listen: fakeMenu().listen, run: () => {}, invoke: async (cmd, args) => { calls.push({ cmd, args: args as never }); } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'menu_set_enabled');
  const state = new Map(calls[0].args.items);
  assert.equal(state.get('photo-keep'), true);
  assert.equal(state.get('export'), true);
  assert.equal(state.get('xmp-save'), false);
  assert.equal(state.get('filmstrip'), false);
  assert.deepEqual(calls[0].args.items, v3MenuEnabled());
});

test('an older desktop build without menu_set_enabled still gets the bridge', async () => {
  const menu = fakeMenu();
  const pressed: (readonly V3CommandId[])[] = [];
  await installV3MenuBridge({ listen: menu.listen, run: (ids) => pressed.push(ids), invoke: async () => { throw new Error('unknown command'); } });
  menu.send('photo-reject');
  assert.deepEqual(pressed, [['photo.setAside']]);
});

test('in a browser tab (no desktop bridge) nothing is installed', async () => {
  const stop = await installV3MenuBridge();
  stop();
});

test('a menu choice is a V3 command, whatever has the focus (not a key a focused slider or field could swallow)', () => {
  assert.deepEqual(v3CommandsForMenu('photo-redo'), ['edit.redo']);
  assert.deepEqual(v3CommandsForMenu('photo-unreview'), ['photo.undecided']);
  // Help › Build information… opens Settings › About (Credits, Licences, the build).
  assert.deepEqual(v3CommandsForMenu('help-build'), ['app.about']);
  assert.equal(v3CommandsForMenu('backup-now'), null);
  assert.equal(v3CommandsForMenu('add'), null);
  assert.equal(v3CommandsForMenu('toString'), null);
});

test('V3 sets exactly the items V2 greys in and out, so V2 sets them all back when it opens again', () => {
  const ids = Object.keys(menuState({ inEditor: false, collage: false, photoCount: 0, selectedCount: 0, hasActivePhoto: false, gridOpen: false, canUndo: false, canRedo: false, hasCopiedEdits: false, editLocked: false }));
  assert.deepEqual([...V2_MENU_STATE_IDS].sort(), ids.sort());
});
