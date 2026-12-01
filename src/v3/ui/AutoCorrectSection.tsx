/**
 * Settings › Auto Correct (owner, 1 Dec 2026; wireframe "Settings: Auto Correct tab"): the camera and lens names from
 * the person's own photos, what each is shown as, and their own changes.
 *
 * - Lists only names found in this person's photos (remembered on this device) and names they added; never the whole
 *   shared list. Cameras or Lenses, "Only my changes (n)", search, + Add.
 * - Edit keeps the person's own name on this device; ↺ puts the shared (or built-in) name back. A download never
 *   replaces a change the person made.
 * - "Check for updates" downloads the shared list (src/providers/sharedNameList.ts); nothing is sent.
 * - One switch for where the names are used: info cards, captions and overlays (on). Saved file names in InFlight never
 *   contain a camera name today, so there is no file-name switch yet.
 * - Display only: originals and their metadata are never changed.
 */
import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { renameRule, type NameKind } from '../../core/autoCorrectNames';
import { myChangeCount, nameRows, type NameRow } from '../../core/nameLibrary';
import { language } from '../../i18n/messages';
import { checkSharedNames, keptNameList, nameListUrl, seenNames, SHARED_NAMES_EVENT, type CheckResult } from '../../providers/sharedNameList';
import { NAME_RULES_EVENT, nameRules, namesOnCards, readSavedNameRules, saveNameRules } from '../../v2/ui/utils/nameRules';
import { T, say } from './text';

const RESULT_WORDS: Record<CheckResult, 'acUpdated' | 'acUpToDate' | 'acOffline' | 'acNotSetUp' | 'acFailed'> = {
  updated: 'acUpdated', same: 'acUpToDate', offline: 'acOffline', 'not-set-up': 'acNotSetUp', failed: 'acFailed',
};

let version = 0;
const subscribe = (listener: () => void) => {
  const bump = () => { version += 1; listener(); };
  window.addEventListener(NAME_RULES_EVENT, bump);
  window.addEventListener(SHARED_NAMES_EVENT, bump);
  return () => { window.removeEventListener(NAME_RULES_EVENT, bump); window.removeEventListener(SHARED_NAMES_EVENT, bump); };
};
const snapshot = () => version;

/** Saves one of the person's names (a new one, or a change), replacing any they had for the same file name. */
function keepOwnName(kind: NameKind, file: string, shown: string) {
  const saved = readSavedNameRules();
  const rule = renameRule(kind, file, shown);
  saveNameRules({ ...saved, yours: [...(saved.yours ?? []).filter((r) => r.id !== rule.id), rule] });
}

function dropOwnName(id: string) {
  const saved = readSavedNameRules();
  saveNameRules({ ...saved, yours: (saved.yours ?? []).filter((r) => r.id !== id) });
}

function Row({ row }: { row: NameRow }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(row.shown);
  const id = useId();
  const save = () => {
    const next = value.trim();
    if (next && next !== row.shown) keepOwnName(row.kind, row.file, next);
    setEditing(false);
  };
  return (
    <li className="v3-ac-row" data-testid="v3-ac-row" data-mine={row.mine ? 'yes' : 'no'}>
      <span className="v3-ac-file" title={row.file}><span className="v3-sr-only">{T.acInFile}: </span>{row.file}</span>
      {editing ? (
        <form className="v3-ac-edit" onSubmit={(event) => { event.preventDefault(); save(); }}>
          <label htmlFor={id} className="v3-sr-only">{T.acShownAs}</label>
          <input id={id} className="v3-share-input" value={value} maxLength={120} autoFocus
            onChange={(event) => setValue(event.currentTarget.value)}
            onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setEditing(false); setValue(row.shown); } }} />
          <button type="submit" className="v3-shell-button">{T.acSave}</button>
          <button type="button" className="v3-shell-button" onClick={() => { setEditing(false); setValue(row.shown); }}>{T.acCancel}</button>
        </form>
      ) : (
        <>
          <span className="v3-ac-shown"><span className="v3-sr-only">{T.acShownAs}: </span>{row.shown}
            {row.mine && <span className="v3-ac-mine" title={T.acMine}> · {T.acMine}</span>}</span>
          <span className="v3-ac-actions">
            {row.mine && row.ruleId && (
              <button type="button" className="v3-shell-button v3-ac-reset" onClick={() => dropOwnName(row.ruleId!)}
                aria-label={say('acReset', { name: row.file })} title={say('acReset', { name: row.file })}>↺</button>
            )}
            <button type="button" className="v3-shell-button" onClick={() => { setValue(row.shown); setEditing(true); }}
              aria-label={say('acEditName', { name: row.file })} title={say('acEditName', { name: row.file })}>{T.acEdit}</button>
          </span>
        </>
      )}
    </li>
  );
}

export function AutoCorrectSection() {
  useSyncExternalStore(subscribe, snapshot, () => 0);
  const [kind, setKind] = useState<NameKind>('camera');
  const [onlyMine, setOnlyMine] = useState(false);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [addFile, setAddFile] = useState('');
  const [addShown, setAddShown] = useState('');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);

  const rules = nameRules();
  // Read again on each render: a few hundred names at most, and saving a name re-renders through the store above.
  const rows = nameRows(seenNames(), rules, { kind, onlyMine, search });
  const mine = myChangeCount(rules);
  const list = keptNameList();
  const cards = namesOnCards();
  const configured = nameListUrl() !== null;
  const date = list ? new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(list.updatedAt)) : '';

  // A message from "Check for updates" goes quietly after a while (nothing waits on it).
  useEffect(() => {
    if (!result) return undefined;
    const timer = window.setTimeout(() => setResult(null), 8_000);
    return () => window.clearTimeout(timer);
  }, [result]);

  const check = async () => {
    setChecking(true);
    setResult(null);
    const outcome = await checkSharedNames({ now: true });
    setChecking(false);
    setResult(outcome);
  };

  const add = () => {
    const file = addFile.trim(), shown = addShown.trim();
    if (!file || !shown) return;
    keepOwnName(kind, file, shown);
    setAdding(false);
    setAddFile('');
    setAddShown('');
  };

  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-autocorrect" data-testid="v3-auto-correct">
      <h3 id="v3-set-autocorrect">{T.acHeading}</h3>
      <p className="v3-muted">{T.acIntro}</p>
      <div className="v3-ac-status">
        <span data-testid="v3-ac-list">{list ? say('acListShared', { date, count: list.names.length }) : T.acListBuiltIn}</span>
        <button type="button" className="v3-shell-button" onClick={() => void check()} disabled={checking}
          title={configured ? T.acCheckHint : T.acNotSetUp} data-testid="v3-ac-check">{checking ? T.acChecking : T.acCheck}</button>
      </div>
      <p role="status" className="v3-muted" data-testid="v3-ac-result">{result ? T[RESULT_WORDS[result]] : ''}</p>

      <div className="v3-ac-filters">
        <div role="group" aria-label={`${T.acCameras} / ${T.acLenses}`} className="v3-ac-kinds">
          {(['camera', 'lens'] as const).map((k) => (
            <button key={k} type="button" className="v3-shell-button" aria-pressed={kind === k} onClick={() => setKind(k)}>
              {kind === k ? '✓ ' : ''}{k === 'camera' ? T.acCameras : T.acLenses}
            </button>
          ))}
        </div>
        <label className="v3-ac-only">
          <input type="checkbox" checked={onlyMine} onChange={(event) => setOnlyMine(event.currentTarget.checked)} data-testid="v3-ac-only-mine" />
          <span>{say('acOnlyMine', { count: mine })}</span>
        </label>
        <label className="v3-field v3-ac-search">
          <span className="v3-sr-only">{T.acSearch}</span>
          <input type="search" className="v3-share-input" placeholder={T.acSearch} value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
        </label>
        <button type="button" className="v3-shell-button" onClick={() => setAdding((a) => !a)} aria-expanded={adding} title={T.acAddHint} data-testid="v3-ac-add">
          + {T.acAdd}
        </button>
      </div>

      {adding && (
        <form className="v3-ac-add-form" onSubmit={(event) => { event.preventDefault(); add(); }} aria-label={T.acAddHint}>
          <label className="v3-field"><span>{T.acInFile}</span>
            <input className="v3-share-input" value={addFile} maxLength={120} onChange={(event) => setAddFile(event.currentTarget.value)} /></label>
          <label className="v3-field"><span>{T.acShownAs}</span>
            <input className="v3-share-input" value={addShown} maxLength={120} onChange={(event) => setAddShown(event.currentTarget.value)} /></label>
          <span className="v3-ac-actions">
            <button type="submit" className="v3-shell-button" disabled={!addFile.trim() || !addShown.trim()}>{T.acSave}</button>
            <button type="button" className="v3-shell-button" onClick={() => setAdding(false)}>{T.acCancel}</button>
          </span>
        </form>
      )}

      <div className="v3-ac-head" aria-hidden="true"><span>{T.acInFile}</span><span>{T.acShownAs}</span></div>
      {rows.length > 0 ? (
        <ul className="v3-ac-list" aria-label={kind === 'camera' ? T.acCameras : T.acLenses}>
          {rows.map((row) => <Row key={`${row.kind}|${row.file}`} row={row} />)}
        </ul>
      ) : (
        <p className="v3-muted" data-testid="v3-ac-empty">{search.trim() || onlyMine ? T.acNoMatch : T.acNone}</p>
      )}

      <label className="v3-switch-row">
        <input type="checkbox" role="switch" checked={cards} data-testid="v3-ac-cards"
          onChange={(event) => { const on = event.currentTarget.checked; const saved = readSavedNameRules(); saveNameRules({ ...saved, apply: { ...saved.apply, cards: on } }); }} />
        <span className="v3-switch-text"><span>{T.acApplyCards}</span><span className="v3-muted">{T.acApplyCardsHint}</span></span>
        <span className="v3-switch-word" aria-hidden="true">{cards ? '✓' : ''}</span>
      </label>
      <p className="v3-muted">{T.acFoot}</p>
    </section>
  );
}
