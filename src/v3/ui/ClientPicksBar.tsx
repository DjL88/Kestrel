/**
 * Choose › the client's picks (owner-approved, 1 Dec 2026): one plain line under the summary, never over a photo. How
 * many photos the client favourited or approved (and how many they asked to change), "Show only these", and "Add them to
 * my picks", which is the only thing that changes the photographer's picks, and only on that press.
 */
import { useState } from 'react';
import type { ClientPicked } from './clientPicksChoose';
import { Icon } from './Icons';
import { T, say } from './text';

export function ClientPicksBar({ picked, only, onOnly, toAdd, onAdd }: {
  picked: ClientPicked;
  only: boolean;
  onOnly: (only: boolean) => void;
  /** The client's picks not yet in the photographer's picks. */
  toAdd: readonly string[];
  onAdd: (ids: readonly string[]) => void;
}) {
  const [added, setAdded] = useState<number | null>(null);
  return (
    <div className="v3-row v3-client-picks-bar" role="group" aria-label={T.clientPicksHeading} data-testid="v3-client-picks-bar">
      <span>
        <Icon name="star" size={14} /> {say('clientPicksCount', { count: picked.ids.size })}
        {picked.changeRequests > 0 && <span className="v3-muted"> · {say('clientPicksChanges', { count: picked.changeRequests })}</span>}
      </span>
      <button type="button" className="v3-button v3-small" aria-pressed={only} onClick={() => onOnly(!only)} data-testid="v3-client-picks-only">
        {only ? T.clientPicksShowAll : T.clientPicksShowOnly}
      </button>
      {toAdd.length > 0 && (
        <button type="button" className="v3-button v3-small" onClick={() => { onAdd(toAdd); setAdded(toAdd.length); }} data-testid="v3-client-picks-add"
          title={T.clientPicksAddTip}>
          {say('clientPicksAdd', { count: toAdd.length })}
        </button>
      )}
      {added !== null && <span className="v3-muted" role="status">{say('clientPicksAdded', { count: added })}</span>}
    </div>
  );
}
