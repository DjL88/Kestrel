/**
 * Settings › Shortcuts (owner's wireframe, 1 Dec: today's Keys sheet, made editable). At the top: "Show keys on buttons"
 * (off by default, so buttons stay short), a search, and Reset all. Below, every command by group, each with its key
 * and Change. Change waits for the next key (Esc cancels); a key that already does something else is never taken
 * without asking: "G already does Go to Choose. Swap them?". The rules are pure, in input/ownKeys.ts.
 */
import { useEffect, useMemo, useState } from 'react';
import { chordLabel, eventChord } from '../../v2/ui/commands/keymap';
import { chordsFor, commandById, type CommandGroup, type V3CommandId } from './input/commands';
import { assignKeys, canChoose, editableCommands, isChanged, keyConflicts, usualKeys } from './input/ownKeys';
import { ShellIcon } from './ShellIcons';
import { updateSettings, useV3Settings } from './settings';
import { T, say } from './text';

const GROUPS: readonly { group: CommandGroup; heading: 'keyGroupPlaces' | 'keyGroupPhoto' | 'keyGroupPanels' }[] = [
  { group: 'places', heading: 'keyGroupPlaces' },
  { group: 'photo', heading: 'keyGroupPhoto' },
  { group: 'panels', heading: 'keyGroupPanels' },
];

interface Ask { id: V3CommandId; chords: string[]; others: V3CommandId[] }

export function ShortcutsSection({ isMac, onDone }: { isMac: boolean; onDone: (text: string) => void }) {
  const settings = useV3Settings();
  const own = settings.keys;
  const [search, setSearch] = useState('');
  const [waiting, setWaiting] = useState<V3CommandId | null>(null);
  const [kept, setKept] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);

  const label = (id: V3CommandId) => T[commandById(id).label];
  const keysText = (chords: readonly string[]) => (chords.length ? chords.map((chord) => chordLabel(chord, isMac)).join(', ') : T.shortcutNoKey);

  const commit = (id: V3CommandId, chords: string[]) => {
    updateSettings((now) => ({ ...now, keys: assignKeys(now.keys, id, chords, isMac) }));
    onDone(say('shortcutDone', { action: label(id), key: keysText(chords) }));
    setAsk(null);
  };

  const tryKeys = (id: V3CommandId, chords: string[]) => {
    const others = [...new Set(chords.flatMap((chord) => keyConflicts(own, id, chord, isMac)))];
    if (others.length) setAsk({ id, chords, others });
    else commit(id, chords);
  };

  // Waiting for a key: the next key pressed (outside a field) is the new one. Nothing else sees it, and Esc only cancels.
  useEffect(() => {
    if (!waiting) return undefined;
    const take = (event: KeyboardEvent) => {
      if (event.key === 'Tab') { setWaiting(null); return; }
      const chord = eventChord(event, isMac);
      if (!chord) return; // a modifier on its own: wait for the rest
      event.preventDefault();
      event.stopImmediatePropagation();
      if (chord === 'Escape') { setWaiting(null); setKept(false); return; }
      if (!canChoose(chord)) { setKept(true); return; }
      setKept(false);
      setWaiting(null);
      tryKeys(waiting, [chord]);
    };
    window.addEventListener('keydown', take, true);
    return () => window.removeEventListener('keydown', take, true);
  });

  const query = search.trim().toLocaleLowerCase();
  const rows = useMemo(() => editableCommands().filter((command) => {
    if (!query) return true;
    const words = `${T[command.label]} ${chordsFor(command.id, isMac, own).map((chord) => chordLabel(chord, isMac)).join(' ')}`;
    return words.toLocaleLowerCase().includes(query);
  }), [query, own, isMac]);
  const anyChanged = editableCommands().some((command) => isChanged(own, command.id, isMac));

  return (
    <section className="v3-settings-section v3-shortcuts" aria-labelledby="v3-set-shortcuts" data-testid="v3-shortcuts">
      <h3 id="v3-set-shortcuts" className="v3-sr-only">{T.settingsTabShortcuts}</h3>
      <label className="v3-switch-row">
        <input type="checkbox" role="switch" checked={settings.keyHints} data-testid="v3-key-hints"
          onChange={(event) => { const keyHints = event.currentTarget.checked; updateSettings((now) => ({ ...now, keyHints })); }} />
        <span className="v3-switch-text"><span>{T.shortcutsHints}</span><span className="v3-muted">{T.shortcutsHintsNote}</span></span>
        <span className="v3-switch-word" aria-hidden="true">{settings.keyHints ? '✓' : ''}</span>
      </label>
      <div className="v3-shortcuts-tools">
        <label className="v3-search">
          <ShellIcon name="search" size={16} />
          <span className="v3-sr-only">{T.shortcutsSearch}</span>
          <input type="search" value={search} placeholder={T.shortcutsSearch} onChange={(event) => setSearch(event.currentTarget.value)} data-testid="v3-shortcuts-search" />
        </label>
        <button type="button" className="v3-shell-button" disabled={!anyChanged} data-testid="v3-shortcuts-reset"
          onClick={() => { updateSettings((now) => ({ ...now, keys: {} })); setAsk(null); onDone(T.shortcutsResetAllDone); }}>
          {T.shortcutsResetAll}
        </button>
      </div>
      <p className="v3-muted">{T.keySheetIntro}</p>
      {rows.length === 0 && <p className="v3-muted" role="status">{say('shortcutsNoMatch', { text: search.trim() })}</p>}
      {GROUPS.map(({ group, heading }) => {
        const mine = rows.filter((command) => command.group === group);
        if (mine.length === 0) return null;
        return (
          <div key={group} className="v3-key-group" role="group" aria-labelledby={`v3-keys-${group}`}>
            <h4 id={`v3-keys-${group}`} className="v3-small-heading">{T[heading]}</h4>
            <ul className="v3-shortcut-list">
              {mine.map((command) => {
                const chords = chordsFor(command.id, isMac, own);
                const changed = isChanged(own, command.id, isMac);
                const name = T[command.label];
                const isWaiting = waiting === command.id;
                return (
                  <li key={command.id} className="v3-shortcut-row" data-testid={`v3-shortcut-${command.id}`}>
                    <span className="v3-shortcut-name">
                      {name}
                      {changed && <span className="v3-shortcut-changed">{T.shortcutChanged}</span>}
                    </span>
                    <span className="v3-shortcut-keys">
                      {isWaiting
                        ? <span className="v3-learning" role="status">{kept ? T.shortcutKept : T.shortcutPress}</span>
                        : chords.length ? chords.map((chord) => <kbd key={chord}>{chordLabel(chord, isMac)}</kbd>) : <span className="v3-muted">{T.shortcutNoKey}</span>}
                    </span>
                    <span className="v3-shortcut-actions">
                      {changed && !isWaiting && (
                        <button type="button" className="v3-shell-icon-button is-small" aria-label={say('shortcutResetFor', { action: name })} title={say('shortcutResetFor', { action: name })}
                          onClick={() => tryKeys(command.id, usualKeys(command.id, isMac))}>
                          <ShellIcon name="reset" size={16} />
                        </button>
                      )}
                      <button type="button" className="v3-shell-button" aria-pressed={isWaiting}
                        aria-label={isWaiting ? say('shortcutPressFor', { action: name }) : say('shortcutChangeFor', { action: name })}
                        onClick={() => { setKept(false); setAsk(null); setWaiting(isWaiting ? null : command.id); }}>
                        {isWaiting ? T.cancel : T.shortcutChange}
                      </button>
                    </span>
                    {ask && ask.id === command.id && (
                      <div className="v3-shortcut-ask" role="alertdialog" aria-labelledby={`v3-ask-${command.id}`}>
                        <p id={`v3-ask-${command.id}`}>
                          {say('shortcutClash', { key: keysText(ask.chords), action: ask.others.map(label).join(', ') })}
                        </p>
                        <div className="v3-shortcut-ask-buttons">
                          <button type="button" className="v3-shell-button is-primary" autoFocus onClick={() => commit(ask.id, ask.chords)} data-testid="v3-shortcut-swap">{T.shortcutSwap}</button>
                          <button type="button" className="v3-shell-button" onClick={() => setAsk(null)}>{T.cancel}</button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
