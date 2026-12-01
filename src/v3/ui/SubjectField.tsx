/**
 * The subject field (Choose › This photo, and the large view on a phone): the plain name ("Puffin", never "probably
 * Puffin"), with a "Not sure — check" marker beside it when the suggestion is unsure: an icon and words, with a tooltip,
 * and read out by a screen reader, never colour alone. Typing over the name makes it the person's own (sure, and a
 * later model run never changes it) and the marker goes. Names are suggested as you type (V2's species and vehicle
 * lists); arrow keys move through them, Enter keeps, Esc leaves it as it was. An emptied field takes the person's name
 * off, so the suggestion shows again. Each change has an Undo beside it.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { V3Engine, V3Photo } from '../contract';
import { cleanSubjectName } from '../../core/subjectName';
import { Icon } from './Icons';
import { loadSuggestionNames, personNameOf, shownSubjectName, subjectNameOf, suggestionsFor } from './subjectNames';
import { hasSpeciesGuess, useSpeciesNames } from './subjectWords';
import { T } from './text';

export function SubjectField({ engine, photo, compact = false }: {
  engine: Pick<V3Engine, 'setSubjectNames'>;
  photo: V3Photo;
  /** Phone: the field and marker on one tight row. */
  compact?: boolean;
}) {
  // A species suggestion in the reader's language (V2's translated names); re-renders when they arrive.
  const speciesNames = useSpeciesNames(hasSpeciesGuess(photo));
  const name = shownSubjectName(subjectNameOf(photo), speciesNames);
  const shown = name?.name ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  /** The person's own name before the last change here, for Undo (undefined: nothing to undo). */
  const [previous, setPrevious] = useState<{ id: string; name: string | null } | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const markId = useId();
  const keysId = useId();

  // Another photo: start clean.
  useEffect(() => { setDraft(null); setOpen(false); setActive(-1); setPrevious(undefined); }, [photo.id]);

  const value = draft ?? shown;
  const hits = useMemo(() => (draft !== null && open ? suggestionsFor(draft, names) : []), [draft, open, names]);
  const showing = hits.length > 0 && !(hits.length === 1 && hits[0] === draft);

  const startTyping = () => {
    if (!names.length) void loadSuggestionNames().then(setNames, () => undefined);
  };

  const commit = (typed: string | null) => {
    setOpen(false);
    setActive(-1);
    setDraft(null);
    if (typed === null) return;
    const next = cleanSubjectName(typed);
    const mine = personNameOf(photo);
    // Unchanged, or the same words as the suggestion with nothing typed: nothing to do.
    if (next === mine || (next !== null && mine === null && next === shown && name?.sure)) return;
    if (next === null && mine === null) return;
    if (engine.setSubjectNames([{ id: photo.id, name: next }]) > 0) setPrevious({ id: photo.id, name: mine });
  };

  const undo = () => {
    if (!previous || previous.id !== photo.id) return;
    engine.setSubjectNames([{ id: photo.id, name: previous.name }]);
    setPrevious(undefined);
    input.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Typing here never reaches Choose's keys (P, X, arrows…); Esc with nothing typed still closes what it closes.
    if (event.key === 'Escape' && draft === null && !showing) { input.current?.blur(); return; }
    event.stopPropagation();
    if (showing && event.key === 'ArrowDown') { event.preventDefault(); setActive((at) => (at + 1) % hits.length); return; }
    if (showing && event.key === 'ArrowUp') { event.preventDefault(); setActive((at) => (at <= 0 ? hits.length - 1 : at - 1)); return; }
    if (event.key === 'Enter') {
      event.preventDefault();
      commit(showing && active >= 0 ? hits[active] : value);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (showing) { setOpen(false); return; }
      setDraft(null);
    }
  };

  const unsure = Boolean(name && !name.sure);
  const tip = !name ? T.subjectPlaceholder : name.source === 'person' ? T.tipSubjectYours : name.sure ? T.tipSubjectSuggested : T.tipSubjectNotSure;

  return (
    <div className={`v3-subject${compact ? ' is-compact' : ''}`} data-testid="v3-subject" data-sure={name ? String(name.sure) : undefined}
      data-source={name?.source}>
      <label className="v3-subject-label" htmlFor={`${listId}-input`}>{T.subjectLabel}</label>
      <span className="v3-subject-row">
        <span className="v3-subject-box">
          <input
            ref={input}
            id={`${listId}-input`}
            type="text"
            role="combobox"
            className="v3-subject-input"
            data-testid="v3-subject-input"
            value={value}
            placeholder={T.subjectPlaceholder}
            title={tip}
            maxLength={120}
            autoComplete="off"
            spellCheck={false}
            aria-autocomplete="list"
            aria-expanded={showing}
            aria-controls={listId}
            aria-activedescendant={showing && active >= 0 ? `${listId}-${active}` : undefined}
            aria-describedby={[unsure ? markId : null, keysId].filter(Boolean).join(' ')}
            onFocus={startTyping}
            onChange={(event) => { setDraft(event.currentTarget.value); setOpen(true); setActive(-1); }}
            onKeyDown={onKeyDown}
            onBlur={() => { if (draft !== null) commit(draft); }}
          />
          {showing && (
            <ul id={listId} role="listbox" aria-label={T.subjectSuggestionsLabel} className="v3-subject-list" data-testid="v3-subject-suggestions">
              {hits.map((hit, index) => (
                <li key={hit} id={`${listId}-${index}`} role="option" aria-selected={index === active}
                  className={index === active ? 'is-active' : undefined}
                  onMouseDown={(event) => { event.preventDefault(); commit(hit); }}>
                  {hit}
                </li>
              ))}
            </ul>
          )}
        </span>
        {unsure && draft === null && (
          <span className="v3-subject-mark" id={markId} title={T.tipSubjectNotSure} data-testid="v3-subject-not-sure">
            <Icon name="review" size={14} /><span>{compact ? T.subjectNotSureShort : T.subjectNotSure}</span>
          </span>
        )}
        {previous && previous.id === photo.id && draft === null && (
          <button type="button" className="v3-button v3-small v3-quiet" title={T.tipSubjectUndo} onClick={undo} data-testid="v3-subject-undo">
            <Icon name="undo" size={14} /><span>{T.subjectUndo}</span>
          </button>
        )}
      </span>
      <span id={keysId} className="v3-sr-only">{T.subjectKeys}</span>
    </div>
  );
}
