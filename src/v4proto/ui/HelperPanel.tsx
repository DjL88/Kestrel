/**
 * The one helper: "Suggestions (2 of 4)". At most three show; each has Apply and Not now (or OK for a note), and an
 * applied suggestion is one Undo step. "Not now" is remembered for this photo and never comes back on its own.
 */
import type { V3Engine, V3Photo } from '../../v3/contract';
import { shownSuggestions, type HelperSuggestion } from '../../core/helperSuggestions';

export function HelperPanel({ engine, photo, all, setAside, onSetAside, applied, onApplied, measuring }: {
  engine: V3Engine;
  photo: V3Photo;
  all: readonly HelperSuggestion[];
  setAside: ReadonlySet<string>;
  onSetAside: (id: string) => void;
  /** The suggestion applied last on this photo, offered as "Undo". */
  applied: string | null;
  onApplied: (id: string | null) => void;
  measuring: boolean;
}) {
  const ready = photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot';
  const { shown, more } = shownSuggestions(all, setAside);
  const open = all.filter((s) => !setAside.has(s.id)).length;
  return (
    <section className="v4-helper" aria-labelledby="v4-helper-title" data-testid="v4-helper">
      <h2 id="v4-helper-title" className="v3-small-heading">
        {open > 0 ? `Suggestions (${shown.length} of ${open})` : 'Suggestions'}
      </h2>
      {!ready || measuring ? <p className="v3-muted">{ready ? 'Looking at the picture.' : 'Suggestions appear once the edit is ready.'}</p>
        : shown.length === 0 ? <p className="v3-muted">Nothing to suggest for this photo.</p>
          : (
            <ul className="v4-suggestions">
              {shown.map((s) => (
                <li key={s.id} className="v4-suggestion" data-kind={s.id}>
                  <p className="v4-suggestion-title">{s.title}</p>
                  <p className="v4-suggestion-reason">{s.reason}</p>
                  <div className="v3-row">
                    {s.patch ? (
                      <>
                        <button type="button" className="v3-button" onClick={() => { engine.updateRecipe(photo.id, s.patch!); onApplied(s.id); onSetAside(s.id); }}>Apply</button>
                        <button type="button" className="v3-button v3-quiet" onClick={() => onSetAside(s.id)}>Not now</button>
                      </>
                    ) : <button type="button" className="v3-button v3-quiet" onClick={() => onSetAside(s.id)}>OK</button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
      {more > 0 && <p className="v3-muted v3-small">{more === 1 ? 'One more after these.' : `${more} more after these.`}</p>}
      {applied && (
        <p className="v4-applied" role="status">
          <span>Applied.</span>
          <button type="button" className="v3-button v3-quiet" onClick={() => { engine.undo(photo.id); onApplied(null); }}>Undo</button>
        </p>
      )}
    </section>
  );
}
