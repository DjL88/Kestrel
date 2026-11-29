/**
 * "Where this runs": This computer (always available, the default) or InFlight cloud (only when connected and agreed,
 * chosen per job, never automatic). A calm block with one line of reason; no pop-up.
 */
import type { CloudState, Placement } from '../../core/jobPlacement';

/** The prototype has no cloud connection: the choice is shown, honestly unavailable. */
export const NO_CLOUD: CloudState = { connected: false, consented: false, online: typeof navigator === 'undefined' ? true : navigator.onLine };

export function JobPlaceChoice({ placement, what, onChoose }: { placement: Placement; what: string; onChoose?: (cloud: boolean) => void }) {
  return (
    <fieldset className="v4-place" data-testid="v4-place">
      <legend className="v3-small-heading">Where this runs</legend>
      <p className="v3-muted v3-small">{what}</p>
      <label className="v3-check">
        <input type="radio" name="v4-place" checked={placement.place === 'local'} onChange={() => onChoose?.(false)} />
        <span>This computer (works offline)</span>
      </label>
      <label className="v3-check">
        <input type="radio" name="v4-place" checked={placement.place === 'cloud'} disabled={!placement.cloudAvailable} onChange={() => onChoose?.(true)} />
        <span>InFlight cloud{placement.cloudWouldHelp ? ' (likely quicker for a batch this size)' : ''}</span>
      </label>
      <p className="v3-muted v3-small">{placement.cloudNote}</p>
    </fieldset>
  );
}
