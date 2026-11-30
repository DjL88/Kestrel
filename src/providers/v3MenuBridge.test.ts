import assert from 'node:assert/strict';
import test from 'node:test';
import { menuState } from '../v2/ui/commands/menuState';
import { installV3MenuBridge, V2_MENU_STATE_IDS, v3KeyForMenu, v3MenuEnabled, v3MenuKeyEvent, type V3MenuKey } from './v3MenuBridge';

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

test('a native menu choice V3 can honour is sent to V3 as its own key', async () => {
  const menu = fakeMenu();
  const pressed: V3MenuKey[] = [];
  const calls: unknown[] = [];
  const stop = await installV3MenuBridge({
    listen: menu.listen, press: (key) => pressed.push(key), invoke: async (cmd, args) => { calls.push([cmd, args]); },
  });
  assert.equal(menu.listening(), true, 'listens for the "menu" event');

  menu.send('photo-keep');
  menu.send('photo-undo');
  menu.send('add');
  menu.send('export');
  menu.send('settings-open');
  assert.deepEqual(pressed.map((key) => key.code), ['KeyP', 'KeyZ', 'KeyO', 'KeyE', 'Comma']);
  assert.equal(pressed[1].mod, true, 'Undo is Mod+Z');

  // V2-only items and unknown ids are ignored quietly.
  menu.send('xmp-save');
  menu.send('lightroom-read');
  menu.send('not-a-menu-item');
  assert.equal(pressed.length, 5);

  stop();
  assert.equal(menu.stopped(), 1);
  menu.send('photo-keep');
  assert.equal(pressed.length, 5, 'nothing after the bridge is stopped');
});

test('the menu greys out what V3 cannot do and turns on what it can', async () => {
  const calls: { cmd: string; args: { items: [string, boolean][] } }[] = [];
  await installV3MenuBridge({ listen: fakeMenu().listen, press: () => {}, invoke: async (cmd, args) => { calls.push({ cmd, args: args as never }); } });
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
  const pressed: V3MenuKey[] = [];
  await installV3MenuBridge({ listen: menu.listen, press: (key) => pressed.push(key), invoke: async () => { throw new Error('unknown command'); } });
  menu.send('view-grid');
  assert.deepEqual(pressed.map((key) => key.code), ['KeyG']);
});

test('in a browser tab (no desktop bridge) nothing is installed', async () => {
  const stop = await installV3MenuBridge();
  stop();
});

test('the key carries Cmd on a Mac and Ctrl elsewhere', () => {
  const undo = v3KeyForMenu('photo-undo')!;
  assert.deepEqual(v3MenuKeyEvent(undo, true), { key: 'z', code: 'KeyZ', metaKey: true, ctrlKey: false, shiftKey: false, bubbles: true, cancelable: true });
  assert.deepEqual(v3MenuKeyEvent(undo, false), { key: 'z', code: 'KeyZ', metaKey: false, ctrlKey: true, shiftKey: false, bubbles: true, cancelable: true });
  assert.equal(v3MenuKeyEvent(v3KeyForMenu('photo-redo')!, false).shiftKey, true);
  assert.equal(v3KeyForMenu('backup-now'), null);
});

test('V3 sets exactly the items V2 greys in and out, so V2 sets them all back when it opens again', () => {
  const ids = Object.keys(menuState({ inEditor: false, collage: false, photoCount: 0, selectedCount: 0, hasActivePhoto: false, gridOpen: false, canUndo: false, canRedo: false, hasCopiedEdits: false, editLocked: false }));
  assert.deepEqual([...V2_MENU_STATE_IDS].sort(), ids.sort());
});
