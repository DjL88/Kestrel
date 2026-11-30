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
import { FROM_V2, commandById, fallbackEventInit, resolveV3Command, type V3CommandId } from './commands';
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
    const down = (event: KeyboardEvent) => {
      if (sent.has(event) || event.isComposing) return;
      // An open sheet (Keys, Settings, Receipts) has the keyboard to itself.
      if (document.querySelector('dialog[open]')) return;
      const { controls: profile, commands: registry, isMac: mac } = latest.current;
      if (keyAlreadyHandled(event.target as Element | null, event)) return;
      const chord = eventChord(event, mac);
      const slot = slotForChord(profile, chord);
      if (slot && chord) {
        const id = commandForSlot(profile, slot);
        event.preventDefault();
        if (!id) return;
        const command = commandById(id);
        if (event.repeat && (!command.allowRepeat || command.hold)) return;
        run(id, 'press', true, chord);
        return;
      }
      const { inField } = keyContext(event.target);
      const command = resolveV3Command({ chord, isMac: mac, inField, repeat: event.repeat, registered: registry.registered() });
      if (!command) return;
      event.preventDefault();
      run(command.id, 'press', false);
    };
    const up = (event: KeyboardEvent) => {
      if (sent.has(event)) return;
      const { controls: profile, isMac: mac } = latest.current;
      // A key-up carries no modifiers once they are released, so match the device slot by the key alone as well.
      const chord = eventChord(event, mac);
      const holdKey = [...held.current.keys()].find((key) => key === chord || key.split('+').pop() === event.code) ?? null;
      const slot = slotForChord(profile, holdKey ?? chord);
      if (!slot) {
        const id = registryHold(latest.current.commands, chord, mac);
        if (id) run(id, 'release', false);
        return;
      }
      const id = commandForSlot(profile, slot);
      if (id && commandById(id).hold) run(id, 'release', true, holdKey ?? chord ?? '');
    };
    const blur = () => {
      for (const init of held.current.values()) sendKey('keyup', init);
      held.current.clear();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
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

/** A held place command the place registered (Before on `\`), so its key-up reaches the place as a release. */
function registryHold(registry: CommandRegistry, chord: string | null, isMac: boolean): V3CommandId | null {
  if (!chord) return null;
  const command = resolveV3Command({ chord, isMac, inField: false, repeat: false, registered: registry.registered() });
  return command && command.hold && command.owner === 'place' ? command.id : null;
}
