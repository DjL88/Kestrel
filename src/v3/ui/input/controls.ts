/**
 * Settings › Controls: macro pads, dials, Stream Deck, Loupedeck (key mode) and TourBox-type controllers.
 *
 * These devices are keyboards to the computer: each button sends a key that the device's own software was set to send.
 * V2's macro pad model is reused (src/v2/ui/commands/pad.ts): the same nine slots (six buttons and a dial turned left,
 * turned right and pressed) and the same F13 to F21 keys, which no ordinary keyboard has, so a pad never clashes with
 * typing. Here each button runs a V3 command, and the dial does one of three things:
 * - slider: turns the slider in use (one step per click), pressing it puts that slider back to Auto;
 * - photos: moves between photos, pressing it keeps the photo;
 * - zoom: zooms, pressing it switches between fit and 100%.
 * Hardware-specific drivers are out of scope; any device that can send keys works. NOT VERIFIED on a real TourBox.
 */
import { FUNCTION_KEY_CHORDS, PAD_SLOTS, type PadSlot } from '../../../v2/ui/commands/pad';
import { V3_COMMANDS, type V3CommandId } from './commands';

export { PAD_SLOTS, type PadSlot };

export type DialMode = 'slider' | 'photos' | 'zoom';
export const DIAL_MODES: readonly DialMode[] = ['slider', 'photos', 'zoom'];

export const BUTTON_SLOTS = ['K1', 'K2', 'K3', 'K4', 'K5', 'K6'] as const satisfies readonly PadSlot[];
export type ButtonSlot = (typeof BUTTON_SLOTS)[number];
export const DIAL_SLOTS = ['KNOB_CCW', 'KNOB_CW', 'KNOB_PRESS'] as const satisfies readonly PadSlot[];
export type DialSlot = (typeof DIAL_SLOTS)[number];

export interface ControlsProfile {
  dial: DialMode;
  /** The key each slot sends, in registry spelling ("F13", "Shift+KeyZ"); empty = not set. */
  chords: Record<PadSlot, string>;
  /** What each button does. */
  buttons: Record<ButtonSlot, V3CommandId | null>;
  /** Read a game controller through V2's map (off by default, as in V2). */
  gamepad: boolean;
}

/** The commands a button can run, in the order Settings lists them. */
export const BUTTON_COMMANDS: readonly V3CommandId[] = [
  'edit.undo', 'edit.redo', 'photo.next', 'photo.prev', 'photo.keep', 'photo.setAside', 'photo.undecided',
  'view.before', 'view.zoom', 'view.zoomIn', 'view.zoomOut', 'view.picks', 'slider.reset',
  'place.choose', 'place.edit', 'place.share', 'jobs.toggle', 'panel.dockCycle',
];

export const DEFAULT_CONTROLS: ControlsProfile = {
  dial: 'slider',
  chords: { ...FUNCTION_KEY_CHORDS },
  buttons: { K1: 'edit.undo', K2: 'photo.next', K3: 'photo.keep', K4: 'view.before', K5: 'view.zoom', K6: 'photo.prev' },
  gamepad: false,
};

const DIAL_COMMANDS: Record<DialMode, Record<DialSlot, V3CommandId>> = {
  slider: { KNOB_CCW: 'slider.down', KNOB_CW: 'slider.up', KNOB_PRESS: 'slider.reset' },
  photos: { KNOB_CCW: 'photo.prev', KNOB_CW: 'photo.next', KNOB_PRESS: 'photo.keep' },
  zoom: { KNOB_CCW: 'view.zoomOut', KNOB_CW: 'view.zoomIn', KNOB_PRESS: 'view.zoom' },
};

const isDial = (slot: PadSlot): slot is DialSlot => (DIAL_SLOTS as readonly string[]).includes(slot);

/** What a slot does now. */
export function commandForSlot(profile: ControlsProfile, slot: PadSlot): V3CommandId | null {
  return isDial(slot) ? DIAL_COMMANDS[profile.dial][slot] : profile.buttons[slot as ButtonSlot] ?? null;
}

/** The slot a chord comes from, or null. */
export function slotForChord(profile: ControlsProfile, chord: string | null): PadSlot | null {
  if (!chord) return null;
  return PAD_SLOTS.find((slot) => profile.chords[slot] === chord) ?? null;
}

/** A learnt key: one key belongs to one slot, so a learnt key is taken off any other slot (never a silent clash). */
export function withLearntChord(profile: ControlsProfile, slot: PadSlot, chord: string): ControlsProfile {
  const chords = { ...profile.chords };
  for (const other of PAD_SLOTS) if (other !== slot && chords[other] === chord) chords[other] = '';
  chords[slot] = chord;
  return { ...profile, chords };
}

export function withButtonCommand(profile: ControlsProfile, slot: ButtonSlot, command: V3CommandId | null): ControlsProfile {
  return { ...profile, buttons: { ...profile.buttons, [slot]: command } };
}

export function withFunctionKeys(profile: ControlsProfile): ControlsProfile {
  return { ...profile, chords: { ...FUNCTION_KEY_CHORDS } };
}

/** Plain keys a pad must not learn, because they would stop typing or the place keys from working. */
export function canLearn(chord: string | null): chord is string {
  return Boolean(chord) && chord !== 'Escape' && chord !== 'Tab' && chord !== 'Shift+Tab';
}

const KNOWN = new Set<string>(V3_COMMANDS.map((command) => command.id));

/** A saved profile read back. Anything unknown falls back to the default for that part. */
export function sanitiseControls(raw: unknown): ControlsProfile {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof ControlsProfile, unknown>>;
  const dial = DIAL_MODES.includes(value.dial as DialMode) ? (value.dial as DialMode) : DEFAULT_CONTROLS.dial;
  const savedChords = (value.chords && typeof value.chords === 'object' ? value.chords : {}) as Record<string, unknown>;
  const chords = Object.fromEntries(PAD_SLOTS.map((slot) => [slot,
    typeof savedChords[slot] === 'string' && (savedChords[slot] as string).length <= 40 ? savedChords[slot] : DEFAULT_CONTROLS.chords[slot]]));
  const savedButtons = (value.buttons && typeof value.buttons === 'object' ? value.buttons : {}) as Record<string, unknown>;
  const buttons = Object.fromEntries(BUTTON_SLOTS.map((slot) => {
    const command = savedButtons[slot];
    if (command === null) return [slot, null];
    return [slot, typeof command === 'string' && KNOWN.has(command) ? command : DEFAULT_CONTROLS.buttons[slot]];
  }));
  return { dial, chords: chords as Record<PadSlot, string>, buttons: buttons as Record<ButtonSlot, V3CommandId | null>, gamepad: value.gamepad === true };
}
