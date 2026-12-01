/**
 * Ctrl/Cmd+K: search every command by name or key and run it (V2's command search, simpler). Rules in commandRanking.ts.
 * A modal sheet like the key sheet: focus starts in the search box, Up and Down (Home, End, Page Up, Page Down) move
 * the highlight, Enter or a click runs it and closes, Esc closes. The highlight is shown with a tick and an outline as
 * well as a colour; the number of matches is announced politely. Each row shows the command's key, so it teaches it.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { chordLabel } from '../../v2/ui/commands/keymap';
import { listable, moveHighlight, searchCommands, type SearchEntry } from './commandRanking';
import { V3_COMMANDS, chordsFor, type V3CommandId } from './input/commands';
import { Sheet } from './Sheet';
import { T, say } from './text';
import './commandSearch.css';

export function CommandSearch({ open, onClose, onRun, isMac, registered }: {
  open: boolean;
  onClose: () => void;
  /** Run the chosen command (after the sheet has closed). */
  onRun: (id: V3CommandId) => void;
  isMac: boolean;
  /** Commands the place on screen has registered. */
  registered: ReadonlySet<V3CommandId>;
}) {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const entries = useMemo<SearchEntry[]>(() => V3_COMMANDS.filter((command) => listable(command, registered)).map((command) => ({
    id: command.id, name: T[command.label], keys: chordsFor(command.id, isMac).map((chord) => chordLabel(chord, isMac)),
  })), [registered, isMac]);
  const hits = useMemo(() => searchCommands(entries, query), [entries, query]);

  // A fresh search each time it opens, with the typing caret in the box (after the sheet has placed its own focus).
  useEffect(() => {
    if (!open) return undefined;
    setQuery('');
    setAt(0);
    const timer = setTimeout(() => input.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, [open]);
  useEffect(() => { setAt(0); }, [query]);

  const choose = (id: V3CommandId) => {
    onClose();
    // After the dialog has closed and given focus back, so the command acts on the place, not on the sheet.
    setTimeout(() => onRun(id), 0);
  };
  const highlighted = hits[Math.min(at, hits.length - 1)] ?? null;
  const rowId = (id: V3CommandId) => `${listId}-${id.replace('.', '-')}`;

  return (
    <Sheet open={open} title={T.cmdSearch} onClose={onClose} testId="v3-command-search">
      <label className="v3-search-label" htmlFor={`${listId}-box`}>{T.searchCommandsLabel}</label>
      <input id={`${listId}-box`} ref={input} type="text" className="v3-search-box" value={query} autoComplete="off" spellCheck={false}
        role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={highlighted ? rowId(highlighted.id) : undefined} placeholder={T.searchCommandsPlaceholder}
        data-testid="v3-command-search-box"
        onChange={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          // Esc always closes (a search field would otherwise take it to clear its text first).
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
          const next = moveHighlight(event.key, Math.min(at, hits.length - 1), hits.length);
          if (next !== null && event.key !== 'Home' && event.key !== 'End') { event.preventDefault(); setAt(next); return; }
          if (next !== null && (event.ctrlKey || event.metaKey)) { event.preventDefault(); setAt(next); return; }
          if (event.key === 'Enter' && highlighted) { event.preventDefault(); choose(highlighted.id); }
        }} />
      <p className="v3-muted v3-search-hint">{T.searchCommandsHint}</p>
      <p className="v3-sr-only" role="status" aria-live="polite" data-testid="v3-command-search-count">
        {hits.length ? say('searchCommandsCount', { n: hits.length }) : say('searchCommandsNone', { query })}
      </p>
      {hits.length === 0 ? (
        <p className="v3-muted" data-testid="v3-command-search-none">{say('searchCommandsNone', { query })}</p>
      ) : (
        <ul id={listId} role="listbox" aria-label={T.cmdSearch} className="v3-search-list">
          {hits.map((hit, index) => {
            const on = index === Math.min(at, hits.length - 1);
            return (
              <li key={hit.id} id={rowId(hit.id)} role="option" aria-selected={on} className={on ? 'v3-search-row is-on' : 'v3-search-row'}
                data-testid="v3-command-search-row" data-command={hit.id}
                onMouseMove={() => { if (!on) setAt(index); }} onClick={() => choose(hit.id)}>
                <span className="v3-search-tick" aria-hidden="true">{on ? '›' : ''}</span>
                <span className="v3-search-name">{hit.name}</span>
                <span className="v3-search-keys">{hit.keys.map((key) => <kbd key={key}>{key}</kbd>)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}
