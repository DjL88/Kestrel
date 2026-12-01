/**
 * Edit › More › Styles › Library (owner, 1 Dec 2026): styles other people shared, listed only after a check, and a way
 * to share one of your own.
 *
 * Calm and offline first: nothing is fetched until the person presses "Check for shared styles"; the last list is kept
 * on this device and shown with no network, with a plain sentence saying the Library could not be reached. Sharing asks
 * first, in words, exactly what is sent (src/core/sharedStyles.ts); nothing is sent before "Share it". A shared style
 * can be withdrawn from this device, which deletes it from the Library. Every state is said in words, never colour alone.
 */
import { useState, type KeyboardEvent } from 'react';
import type { Style } from '../../../core/styles';
import {
  libraryConfigured, readLibrary, setSharedId, sharedIds, shareToLibrary, withdrawFromLibrary, type LibraryRead, type ShareResult,
} from '../styleLibraryClient';
import { T, say, type TextKey } from '../text';
import { areasLine, genreWord, sourceWord, styleName } from './styleWords';

const SHARE_WORDS: Readonly<Record<ShareResult, TextKey>> = {
  sent: 'libraryShareSent', 'signed-out': 'librarySignedOut', offline: 'libraryShareOffline', unavailable: 'libraryShareUnavailable',
  full: 'libraryShareFull', busy: 'libraryShareBusy', refused: 'libraryShareRefused', failed: 'libraryShareFailed',
};

export interface StylesLibraryProps {
  styles: Style[];
  onStyles: (styles: Style[]) => void;
  mine: Style[];
  ready: boolean;
  /** The Library style on this photo now, if any. */
  appliedId: string | null;
  onApply: (style: Style) => void;
}

type Status = { kind: 'idle' } | { kind: 'loading' } | { kind: 'read'; read: LibraryRead };

export function StylesLibrary({ styles, onStyles, mine, ready, appliedId, onApply }: StylesLibraryProps) {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [choice, setChoice] = useState<string>('');
  const [asking, setAsking] = useState<Style | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [shared, setShared] = useState<Record<string, string>>(() => sharedIds());

  const check = async () => {
    setStatus({ kind: 'loading' });
    const read = await readLibrary();
    if (read.state === 'fresh') onStyles(read.list.styles);
    else if (read.state === 'offline' && read.list) onStyles(read.list.styles);
    setStatus({ kind: 'read', read });
  };

  const statusLine = (): string | null => {
    if (!libraryConfigured()) return T.libraryNotInBuild;
    if (status.kind === 'loading') return T.libraryLoading;
    if (status.kind !== 'read') return styles.length ? T.libraryKept : null;
    const read = status.read;
    if (read.state === 'not-configured') return T.libraryNotInBuild;
    if (read.state === 'unavailable') return T.libraryUnavailable;
    if (read.state === 'offline') return read.list?.styles.length ? say('libraryOffline', { day: read.list.day ?? '' }) : T.libraryOfflineNone;
    return read.list.styles.length ? say('libraryCount', { count: read.list.styles.length }) : T.libraryEmpty;
  };

  const share = async (style: Style) => {
    setBusy(true);
    const { result, id } = await shareToLibrary(style);
    setBusy(false);
    setAsking(null);
    if (result === 'sent' && id) { setSharedId(style.id, id); setShared(sharedIds()); }
    setNote(result === 'sent' ? say('libraryShareSent', { name: style.name }) : T[SHARE_WORDS[result]]);
  };

  const withdraw = async (style: Style) => {
    const libraryId = shared[style.id];
    if (!libraryId) return;
    setBusy(true);
    const result = await withdrawFromLibrary(libraryId);
    setBusy(false);
    if (result === 'withdrawn') { setSharedId(style.id, null); setShared(sharedIds()); }
    setNote(result === 'withdrawn' ? say('libraryWithdrawn', { name: style.name }) : result === 'signed-out' ? T.librarySignedOut : T.libraryWithdrawFailed);
  };

  const escape = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation(); // closes this question only
    setAsking(null);
  };

  const chosen = mine.find((s) => s.id === choice) ?? mine[0] ?? null;
  const line = statusLine();
  const sharedMine = mine.filter((s) => shared[s.id]);

  return (
    <section aria-labelledby="v3-style-library" className="v3-style-save" data-testid="v3-style-library">
      <h4 id="v3-style-library" className="v3-small-heading">{T.libraryTitle}</h4>
      <p className="v3-muted v3-tool-hint">{T.libraryHint}</p>
      {libraryConfigured() && (
        <div className="v3-tool-row">
          <button type="button" className="v3-button v3-small" onClick={() => void check()} disabled={status.kind === 'loading'} data-testid="v3-library-check">
            {T.libraryCheck}
          </button>
        </div>
      )}
      {line && <p className="v3-muted" role="status" data-testid="v3-library-status">{line}</p>}

      {styles.length > 0 && (
        <ul className="v3-style-list" data-testid="v3-library-list">
          {styles.map((style) => (
            <li key={style.id} className="v3-style-row">
              <button type="button" className="v3-style-apply" disabled={!ready} data-style-id={style.id} data-applied={appliedId === style.id}
                onClick={() => onApply(style)}>
                <span className="v3-style-thumb" aria-hidden="true" />
                <span className="v3-style-words">
                  <b>{styleName(style)}</b>
                  <span className="v3-muted">{sourceWord(style)}{style.genres[0] ? ` · ${genreWord(style.genres[0])}` : ''}</span>
                  {style.areas?.length ? <span className="v3-muted">{areasLine(style)}</span> : null}
                </span>
                {appliedId === style.id && <span className="v3-style-on"><span aria-hidden="true">✓ </span>{T.stylesApplied}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}

      {libraryConfigured() && mine.length > 0 && (
        <div className="v3-tool-row">
          <select className="v3-input" aria-label={T.libraryShareWhich} value={chosen?.id ?? ''} onChange={(e) => setChoice(e.target.value)} data-testid="v3-library-share-which">
            {mine.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <button type="button" className="v3-button v3-small" disabled={!chosen || busy} onClick={() => { setNote(null); setAsking(chosen); }} data-testid="v3-library-share">
            {T.libraryShare}
          </button>
        </div>
      )}

      {asking && (
        <div className="v3-tool-confirm" role="group" aria-label={say('libraryShareAsk', { name: asking.name })} onKeyDown={escape} data-testid="v3-library-share-ask">
          <p><b>{say('libraryShareAsk', { name: asking.name })}</b></p>
          <p className="v3-muted">{T.libraryShareWhat}</p>
          <div className="v3-tool-row">
            <button type="button" className="v3-button v3-small" autoFocus disabled={busy} onClick={() => void share(asking)} data-testid="v3-library-share-agree">
              {T.libraryShareAgree}
            </button>
            <button type="button" className="v3-button v3-small" onClick={() => setAsking(null)}>{T.stylesCancel}</button>
          </div>
        </div>
      )}

      {sharedMine.length > 0 && (
        <ul className="v3-style-list" aria-label={T.libraryYourShared}>
          {sharedMine.map((s) => (
            <li key={s.id} className="v3-tool-row">
              <span>{say('libraryShared', { name: s.name })}</span>
              <button type="button" className="v3-button v3-small" disabled={busy} onClick={() => void withdraw(s)} data-testid="v3-library-withdraw">
                {T.libraryWithdraw}
              </button>
            </li>
          ))}
        </ul>
      )}
      {note && <p className="v3-tool-note" role="status" data-testid="v3-library-note">{note}</p>}
    </section>
  );
}
