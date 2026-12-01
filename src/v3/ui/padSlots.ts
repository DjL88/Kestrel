/** A macro pad's slot as people read it: "Dial left", "Button 3" (Settings › Peripherals, messages after Learn). */
import type { PadSlot } from './input/controls';
import { T, say } from './text';

export function slotName(slot: PadSlot): string {
  if (slot === 'KNOB_CCW') return T.slotDialLeft;
  if (slot === 'KNOB_CW') return T.slotDialRight;
  if (slot === 'KNOB_PRESS') return T.slotDialPress;
  return say('slotButton', { n: Number(slot.slice(1)) });
}
