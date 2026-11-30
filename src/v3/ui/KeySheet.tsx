/**
 * The key sheet (?): every key the places answer to, grouped, from the one command list (input/commands.ts), plus what
 * each button and the dial of a macro pad does (Settings › Controls). It traps focus, closes on Esc and gives focus back.
 */
import { chordLabel } from '../../v2/ui/commands/keymap';
import { commandForSlot, PAD_SLOTS, type ControlsProfile, type PadSlot } from './input/controls';
import { V3_COMMANDS, chordsFor, commandById, type CommandGroup } from './input/commands';
import { Sheet } from './Sheet';
import { T, say } from './text';

const GROUPS: readonly { group: CommandGroup; heading: 'keyGroupPlaces' | 'keyGroupPhoto' | 'keyGroupPanels' }[] = [
  { group: 'places', heading: 'keyGroupPlaces' },
  { group: 'photo', heading: 'keyGroupPhoto' },
  { group: 'panels', heading: 'keyGroupPanels' },
];

export function slotName(slot: PadSlot): string {
  if (slot === 'KNOB_CCW') return T.slotDialLeft;
  if (slot === 'KNOB_CW') return T.slotDialRight;
  if (slot === 'KNOB_PRESS') return T.slotDialPress;
  return say('slotButton', { n: Number(slot.slice(1)) });
}

export function KeySheet({ open, onClose, isMac, controls }: { open: boolean; onClose: () => void; isMac: boolean; controls: ControlsProfile }) {
  return (
    <Sheet open={open} title={T.keySheetTitle} onClose={onClose} testId="v3-key-sheet">
      <p className="v3-muted">{T.keySheetIntro}</p>
      {GROUPS.map(({ group, heading }) => (
        <section key={group} className="v3-key-group" aria-labelledby={`v3-keys-${group}`}>
          <h3 id={`v3-keys-${group}`} className="v3-small-heading">{T[heading]}</h3>
          <dl className="v3-key-list">
            {V3_COMMANDS.filter((command) => command.group === group && command.chords.length > 0 && command.id !== 'view.picks').map((command) => (
              <div key={command.id} className="v3-key-row">
                <dt>{T[command.label]}</dt>
                <dd>{chordsFor(command.id, isMac).map((chord) => <kbd key={chord}>{chordLabel(chord, isMac)}</kbd>)}</dd>
              </div>
            ))}
            {group === 'panels' && PAD_SLOTS.filter((slot) => controls.chords[slot]).map((slot) => {
              const id = commandForSlot(controls, slot);
              return (
                <div key={slot} className="v3-key-row">
                  <dt>{slotName(slot)}: {id ? T[commandById(id).label] : T.nothing}</dt>
                  <dd><kbd>{chordLabel(controls.chords[slot], isMac)}</kbd></dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
    </Sheet>
  );
}
