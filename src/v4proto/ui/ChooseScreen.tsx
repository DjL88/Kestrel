/**
 * Choose: the grid with a word for each suggestion ("Best", "Good", "Have a look"), never colour alone, and the
 * selected photo beside it with its reasons. Keys: arrows move, K keep, X skip, U undecided, 1 to 5 stars, 0 none.
 * The app never rejects. One filter menu instead of many toggles.
 */
import { useEffect, useMemo, useState } from 'react';
import type { V4Engine } from '../engine/engine';
import type { Photo } from '../engine/types';
import { editList, useSnapshot } from './App';

type Filter = 'all' | 'best' | 'kept' | 'undecided' | 'look';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All photos' }, { id: 'best', label: 'Suggested best' }, { id: 'kept', label: 'Kept' },
  { id: 'undecided', label: 'Not decided' }, { id: 'look', label: 'Have a look' },
];
export const TIER_WORD = { best: '★ Best', good: 'Good', look: 'Have a look' } as const;

const inField = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA');

export function ChooseScreen({ engine, onOpen, onNext }: { engine: V4Engine; onOpen: (id: string, where: 'edit' | 'export') => void; onNext: () => void }) {
  const snap = useSnapshot(engine);
  const [filter, setFilter] = useState<Filter>('all');
  const [currentId, setCurrentId] = useState<string | null>(null);
  const shown = useMemo(() => snap.photos.filter((p) => {
    if (filter === 'best') return p.tier === 'best';
    if (filter === 'kept') return p.decision === 'keep';
    if (filter === 'undecided') return p.decision === null;
    if (filter === 'look') return p.tier === 'look';
    return true;
  }), [snap.photos, filter]);
  const index = Math.max(0, shown.findIndex((p) => p.id === currentId));
  const current: Photo | undefined = shown[index];
  const bestUndecided = snap.photos.filter((p) => p.tier === 'best' && p.decision === null).length;
  const toEdit = editList(engine).length;

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (inField(e.target) || e.ctrlKey || e.metaKey || e.altKey || !current) return;
      const columns = Math.max(1, Math.floor((document.querySelector('.v4-grid')?.clientWidth ?? 800) / 180));
      const go = (d: number) => { const next = shown[Math.max(0, Math.min(shown.length - 1, index + d))]; if (next) setCurrentId(next.id); };
      const k = e.key.toLowerCase();
      if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowDown') go(columns); else if (e.key === 'ArrowUp') go(-columns);
      else if (k === 'k' || k === 'p') engine.setDecision(current.id, 'keep');
      else if (k === 'x') engine.setDecision(current.id, 'skip');
      else if (k === 'u') engine.setDecision(current.id, null);
      else if (/^[0-5]$/.test(e.key)) engine.setStars(current.id, Number(e.key));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  });

  return (
    <>
      <main className="v4-main">
        <div className="v4-choose">
          <section aria-label="Photos">
            <div className="v4-choose-head">
              <label className="v4-row">Show
                <select value={filter} onChange={(e) => setFilter(e.currentTarget.value as Filter)}>
                  {FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                </select>
              </label>
              <span className="muted small">{shown.length} shown<span className="keys"> · keys: <kbd>K</kbd> keep, <kbd>X</kbd> skip, <kbd>1</kbd>–<kbd>5</kbd> stars, arrows move</span></span>
            </div>
            <ul className="v4-grid">
              {shown.map((p) => (
                <li key={p.id}>
                  <button type="button" className="v4-tile" aria-current={p.id === current?.id} onClick={() => setCurrentId(p.id)} onDoubleClick={() => p.state === 'ready' && onOpen(p.id, 'edit')} data-testid="v4-tile"
                    aria-label={`${p.name}${p.tier ? `, ${TIER_WORD[p.tier]}` : ''}${p.decision === 'keep' ? ', kept' : p.decision === 'skip' ? ', skipped' : ''}`}>
                    <span className="pic">{p.thumbUrl ? <img className="photo" src={p.thumbUrl} alt="" loading="lazy" /> : <span className="muted small">{p.state === 'unreadable' ? 'Cannot open' : 'Reading'}</span>}</span>
                    <span className="meta">
                      {p.tier && <span className={`v4-tag ${p.tier}`}>{TIER_WORD[p.tier]}</span>}
                      {p.decision === 'keep' && <span className="v4-tag kept">Kept</span>}
                      {p.decision === 'skip' && <span className="v4-tag">Skipped</span>}
                      {p.burst.size > 1 && p.burst.rank === 0 && <span className="muted">burst of {p.burst.size}</span>}
                      {p.stars > 0 && <span aria-label={`${p.stars} stars`}>{'★'.repeat(p.stars)}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <aside className="v4-side v4-panel" aria-label="This photo">
            <h2>This photo</h2>
            {current ? (
              <>
                <div className="big">{current.thumbUrl ? <img className="photo" src={current.thumbUrl} alt={current.name} /> : <span className="muted">No preview</span>}</div>
                <p className="small">{current.name}</p>
                {current.problem && <p>{current.problem}</p>}
                {current.reasons[0] && <p data-testid="v4-verdict"><b>{current.reasons[0]}</b></p>}
                {current.reasons.length > 1 && <details className="small"><summary>Why?</summary><ul className="v4-reasons">{current.reasons.slice(1).map((r) => <li key={r}>{r}</li>)}</ul></details>}
                <div className="v4-row">
                  <button type="button" className="btn" aria-pressed={current.decision === 'keep'} onClick={() => engine.setDecision(current.id, current.decision === 'keep' ? null : 'keep')}>{current.decision === 'keep' ? 'Kept ✓' : 'Keep'} <kbd>K</kbd></button>
                  <button type="button" className="btn" aria-pressed={current.decision === 'skip'} onClick={() => engine.setDecision(current.id, current.decision === 'skip' ? null : 'skip')}>{current.decision === 'skip' ? 'Skipped' : 'Skip'} <kbd>X</kbd></button>
                </div>
                <div className="v4-stars" role="group" aria-label="Stars">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" aria-label={`${n} star${n === 1 ? '' : 's'}`} aria-pressed={current.stars >= n} onClick={() => engine.setStars(current.id, current.stars === n ? 0 : n)}>{current.stars >= n ? '★' : '☆'}</button>
                  ))}
                </div>
                <div className="v4-row">
                  <button type="button" className="btn" disabled={current.state !== 'ready'} onClick={() => onOpen(current.id, 'edit')} data-testid="v4-open-edit">Edit this photo</button>
                  <button type="button" className="btn quiet" disabled={current.state !== 'ready'} onClick={() => onOpen(current.id, 'export')}>Export</button>
                </div>
              </>
            ) : <p className="muted">Select a photo.</p>}
          </aside>
        </div>
      </main>
      <footer className="v4-foot">
        <span className="grow v4-status">{snap.counts.kept} kept · {snap.photos.filter((p) => p.decision === null).length} not decided{snap.counts.reading > 0 ? ` · reading ${snap.counts.reading}` : ''}</span>
        <button type="button" className="btn" disabled={bestUndecided === 0} onClick={() => engine.keepAllBest()}>Keep all suggested best ({bestUndecided})</button>
        <button type="button" className="btn main" disabled={toEdit === 0} onClick={onNext}>
          Next: Edit {toEdit}
        </button>
      </footer>
    </>
  );
}
