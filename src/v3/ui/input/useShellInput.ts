/**
 * Every key, pad button, dial click and game-controller button goes through here to one command (input/commands.ts).
 *
 * Order for a key press:
 * 1. Keys a control already handled, and Space or Enter on a focused control, are left alone (V2's `keyAlreadyHandled`).
 * 2. A key a macro pad or dial slot sends (Settings › Controls) runs that slot's command.
 * 3. Otherwise the key's command: a place command only when the place registered it (else the place's own key
 *    handling keeps it), a shell command always.
 * Running a command: the place's handler if it registered one; a shell command in the shell; otherwise, for a device,
 * the command's usual key is sent to the place (so pads work with places that only listen for keys). Keys sent this way
 * are marked so the shell never runs them twice. Before (`\`) is held while the device button is held.
 * Game controllers use V2's map and reader unchanged (src/v2/ui/commands/useGamepad.ts), translated by `FROM_V2`.
 */
import { useEffect, useMemo, useRef } from 'react';
import { eventChord, keyAlreadyHandled } from '../../../v2/ui/commands/keymap';
import { loadGamepadProfile } from '../../../v2/ui/commands/gamepad';
import { useGamepad } from '../../../v2/ui/commands/useGamepad';
import { keyContext } from '../keyContext';
import type { CommandPhase, CommandRegistry } from '../shellContext';
import { V3_MENU_COMMAND, type MenuTextAction, type V3MenuCommandDetail } from '../../../providers/v3MenuBridge';
import { FROM_V2, V3_COMMANDS, commandById, fallbackEventInit, resolveV3Command, type V3CommandId } from './commands';
import { commandForSlot, slotForChord, type ControlsProfile } from './controls';

const sent = new WeakSet<Event>();

/** Sends a key to the place as if typed, at the focused element (so both element and window listeners hear it). */
function sendKey(type: 'keydown' | 'keyup', init: KeyboardEventInit) {
  const target = (document.activeElement as HTMLElement | null) ?? document.body;
  const event = new KeyboardEvent(type, init);
  sent.add(event);
  target.dispatchEvent(event);
}

export interface ShellInputOptions {
  isMac: boolean;
  controls: ControlsProfile;
  commands: CommandRegistry;
  /** Runs a shell command (places, Jobs, keys, Settings, Add photos, docking, the slider in use). */
  runShell: (id: V3CommandId) => void;
  /** A game controller connected or went (its name), for Settings. */
  onGamepad?: (name: string | null) => void;
}

export function useShellInput({ isMac, controls, commands, runShell, onGamepad }: ShellInputOptions): (id: V3CommandId, phase?: CommandPhase) => void {
  const latest = useRef({ isMac, controls, commands, runShell });
  latest.current = { isMac, controls, commands, runShell };
  /** Fallback keys held down for a held device button, by the chord of that button. */
  const held = useRef(new Map<string, KeyboardEventInit>());

  const run = useRef((id: V3CommandId, phase: CommandPhase, fromDevice: boolean, holdKey?: string) => {
    const { commands: registry, isMac: mac, runShell: shell } = latest.current;
    const handler = registry.handler(id);
    if (handler) { handler(phase); return; }
    const command = commandById(id);
    if (command.owner === 'shell') { if (phase === 'press') shell(id); return; }
    if (!fromDevice || !command.fallback) return;
    const init = fallbackEventInit(command.fallback, mac);
    if (command.hold && holdKey !== undefined) {
      if (phase === 'press') { held.current.set(holdKey, init); sendKey('keydown', init); }
      else { const was = held.current.get(holdKey); held.current.delete(holdKey); if (was) sendKey('keyup', was); }
      return;
    }
    if (phase === 'press') { sendKey('keydown', init); sendKey('keyup', init); }
  }).current;

  useEffect(() => {
    // An open sheet (Keys, Settings, Receipts) has the keyboard to itself, Learn included.
    const sheetOpen = () => Boolean(document.querySelector('dialog[open]'));

    /** The slot a device key comes from. A key-up carries no modifiers once they are released, so a held key also matches by its key alone. */
    const deviceSlot = (event: KeyboardEvent) => {
      const { controls: profile, isMac: mac } = latest.current;
      const chord = eventChord(event, mac);
      if (event.type === 'keyup') {
        const holdKey = [...held.current.keys()].find((key) => key === chord || key.split('+').pop() === event.code);
        if (holdKey) return { slot: slotForChord(profile, holdKey), chord: holdKey };
      }
      return { slot: slotForChord(profile, chord), chord };
    };

    // Device keys (a pad's or dial's) are taken first, before any place hears them, down and up: the place gets the
    // command (or its usual key), never the pad's own key, so a dial's key-up cannot commit a slider on every click.
    const deviceDown = (event: KeyboardEvent) => {
      if (sent.has(event) || event.isComposing || sheetOpen()) return;
      const { slot, chord } = deviceSlot(event);
      if (!slot || !chord) return;
      // A pad learnt on a plain letter or digit never takes that key from a text field.
      if (/^(Key|Digit)/.test(chord) && keyContext(event.target).inField && !(event.target as Element | null)?.matches?.('input[type="range"]')) return;
      event.preventDefault();
      event.stopPropagation();
      const id = commandForSlot(latest.current.controls, slot);
      if (!id) return;
      const command = commandById(id);
      if (event.repeat && (!command.allowRepeat || command.hold)) return;
      run(id, 'press', true, chord);
    };
    const deviceUp = (event: KeyboardEvent) => {
      if (sent.has(event) || sheetOpen()) return;
      const { slot, chord } = deviceSlot(event);
      if (!slot) return;
      event.preventDefault();
      event.stopPropagation();
      const id = commandForSlot(latest.current.controls, slot);
      if (id && commandById(id).hold) run(id, 'release', true, chord ?? '');
    };

    const down = (event: KeyboardEvent) => {
      if (sent.has(event) || event.isComposing || sheetOpen()) return;
      const { commands: registry, isMac: mac } = latest.current;
      if (keyAlreadyHandled(event.target as Element | null, event)) return;
      const { inField } = keyContext(event.target);
      const command = resolveV3Command({ chord: eventChord(event, mac), isMac: mac, inField, repeat: event.repeat, registered: registry.registered() });
      if (!command) return;
      event.preventDefault();
      run(command.id, 'press', false);
    };
    const up = (event: KeyboardEvent) => {
      if (sent.has(event)) return;
      const id = registryHold(latest.current.commands, eventChord(event, latest.current.isMac), latest.current.isMac);
      if (id) run(id, 'release', false);
    };
    const blur = () => {
      for (const init of held.current.values()) sendKey('keyup', init);
      held.current.clear();
    };
    // The last Ctrl/Cmd key press: when the page already acted on it (a place took Ctrl+A, Ctrl+Shift+C …) and the
    // desktop menu then reports the same shortcut as its own item, the item is not run a second time.
    let lastModKey: { at: number; event: KeyboardEvent } | null = null;
    const noteModKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !sent.has(event)) lastModKey = { at: performance.now(), event };
    };
    // A native desktop menu choice (src/providers/v3MenuBridge.ts) runs as a pad button does: it is not typing, so a
    // focused slider or field does not stop it. The first command listed that the place can run is run. Undo, Redo and
    // Select all act on the text when the focus is in a text field. With a sheet open (Settings, Keys) only the menu's
    // own app items run (Settings › Your own AI… scrolls an open Settings), so nothing changes behind the sheet.
    const menu = (event: Event) => {
      const detail = (event as CustomEvent<Partial<V3MenuCommandDetail> | null>).detail;
      const echo = lastModKey !== null && performance.now() - lastModKey.at < MENU_ECHO_MS ? lastModKey.event : null;
      lastModKey = null;
      if (echo?.defaultPrevented) return;
      // In a text field: on a Mac the menu is the only thing that edits the text; elsewhere a key the webview also
      // heard has already done it.
      if (detail?.text && focusedTextField(document.activeElement)) {
        if (!(echo && !latest.current.isMac)) textAction(detail.text);
        return;
      }
      // A shortcut typed in a text field (Ctrl/Cmd+Shift+V …) stays with the field; the same item chosen with the mouse acts.
      if (echo && focusedTextField(document.activeElement)) return;
      const ids = detail?.ids ?? [];
      const open = sheetOpen();
      const { commands: registry } = latest.current;
      const id = ids.find((one) => V3_COMMANDS.some((command) => command.id === one)
        && (!open || one.startsWith('app.'))
        && (Boolean(registry.handler(one)) || commandById(one).owner === 'shell' || Boolean(commandById(one).fallback)));
      if (id) run(id, 'press', true);
    };
    window.addEventListener('keydown', noteModKey, true);
    window.addEventListener(V3_MENU_COMMAND, menu);
    window.addEventListener('keydown', deviceDown, true);
    window.addEventListener('keyup', deviceUp, true);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', noteModKey, true);
      window.removeEventListener(V3_MENU_COMMAND, menu);
      window.removeEventListener('keydown', deviceDown, true);
      window.removeEventListener('keyup', deviceUp, true);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [run]);

  // Game controllers: V2's reader and map; a held "before" is a toggle on a controller (it has no key-up of its own).
  const before = useRef(false);
  const gamepadProfile = useMemo(loadGamepadProfile, []);
  useGamepad({
    enabled: controls.gamepad,
    profile: gamepadProfile,
    onConnection: onGamepad,
    onFire: (fire) => {
      const id = fire.command ? FROM_V2[fire.command] : undefined;
      if (!id) return;
      if (commandById(id).hold) {
        before.current = !before.current;
        run(id, before.current ? 'press' : 'release', true, 'gamepad');
        return;
      }
      run(id, 'press', true);
    },
  });

  return (id, phase = 'press') => run(id, phase, true);
}

/** How soon after a Ctrl/Cmd key the page acted on a menu item with the same shortcut is taken as that key's echo. */
const MENU_ECHO_MS = 300;

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number']);

/** The focused text field (input, text area or editable text), or null. */
export function focusedTextField(active: Element | null): HTMLInputElement | HTMLTextAreaElement | HTMLElement | null {
  if (!active) return null;
  const tag = active.tagName.toUpperCase();
  if (tag === 'TEXTAREA') return active as HTMLTextAreaElement;
  if (tag === 'INPUT') return TEXT_INPUT_TYPES.has(((active as HTMLInputElement).type || 'text').toLowerCase()) ? active as HTMLInputElement : null;
  return (active as HTMLElement).isContentEditable ? active as HTMLElement : null;
}

/** Undo, Redo or Select all on the focused text field, as the system's own Edit menu would. */
function textAction(action: MenuTextAction): void {
  const field = focusedTextField(document.activeElement);
  if (!field) return;
  if (action === 'selectAll' && 'select' in field && typeof field.select === 'function') field.select();
  else document.execCommand(action);
}

/** A held place command the place registered (Before on `\`), so its key-up reaches the place as a release. */
function registryHold(registry: CommandRegistry, chord: string | null, isMac: boolean): V3CommandId | null {
  if (!chord) return null;
  const command = resolveV3Command({ chord, isMac, inField: false, repeat: false, registered: registry.registered() });
  return command && command.hold && command.owner === 'place' ? command.id : null;
}
