/**
 * Choose's selection bar › Combine…: make one new photo from the ticked photos, a panorama or a focus stack (combine.ts).
 * Like Set subject… and Apply edits to selected…, it opens a small form under the bar, never over the photos: the two
 * ways, each said in one line, what the new photo is made from, and Make it. When the selection cannot be combined that
 * way (too few, too many, a photo that cannot be read at full size) the form says so and Make it waits. The work runs in
 * Jobs, where it can be stopped; its receipt has one Undo. A preview: shown only with Settings › Combine photos on.
 */
import { useId, useMemo, useState } from 'react';
import type { V3Engine, V3Photo } from '../contract';
import type { CombineHow } from '../../core/combinePhotos';
import { combineSelection, selectionProblem, startCombine } from './combine';
import { Icon } from './Icons';
import { useSay } from './shellContext';
import { T, say } from './text';

const WAYS: readonly { how: CombineHow; word: 'combinePanorama' | 'combineStack'; hint: 'combinePanoramaHint' | 'combineStackHint' }[] = [
  { how: 'panorama', word: 'combinePanorama', hint: 'combinePanoramaHint' },
  { how: 'focus-stack', word: 'combineStack', hint: 'combineStackHint' },
];

export function CombineActions({ engine, ids, photos }: {
  engine: V3Engine;
  /** The ticked photos. */
  ids: readonly string[];
  /** Every photo, in the order Choose shows the shoot. */
  photos: readonly V3Photo[];
}) {
  const tell = useSay();
  const [open, setOpen] = useState(false);
  const [how, setHow] = useState<CombineHow>('panorama');
  const problemId = useId();
  const selected = useMemo(() => combineSelection(photos, ids), [photos, ids]);
  const problem = selectionProblem(how, selected);

  const close = () => setOpen(false);
  const start = () => {
    if (problem) return;
    const { name } = startCombine(engine, how, selected, { onEnd: (tone, text) => tell(tone, text) });
    tell('info', say('combineStarted', { name }));
    close();
  };

  return (
    <>
      <button type="button" className="v3-button" title={T.tipCombine} aria-expanded={open} onClick={() => setOpen(!open)} data-testid="v3-combine">
        <span>{T.combineButton}</span>
      </button>
      {open && (
        <form className="v3-bulk-form" data-testid="v3-combine-form" aria-label={say('combineHeading', { count: ids.length })}
          onSubmit={(event) => { event.preventDefault(); start(); }}
          onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); close(); } }}>
          <strong>{say('combineHeading', { count: ids.length })}</strong>
          <fieldset className="v3-bulk-parts">
            <legend className="v3-sr-only">{T.combineButton}</legend>
            {WAYS.map((way, index) => (
              <label key={way.how} className="v3-check">
                <input type="radio" name="v3-combine-how" value={way.how} checked={how === way.how} autoFocus={index === 0}
                  onChange={() => setHow(way.how)} data-testid={`v3-combine-${way.how}`} />
                <span><strong>{T[way.word]}</strong> <span className="v3-muted">{T[way.hint]}</span></span>
              </label>
            ))}
          </fieldset>
          <p className="v3-muted">{T.combineNote}</p>
          {problem && <p id={problemId} role="status" data-testid="v3-combine-problem"><Icon name="warning" size={14} /> <span>{problem}</span></p>}
          <span className="v3-bulk-row">
            <button type="submit" className="v3-button" disabled={!!problem} aria-describedby={problem ? problemId : undefined} data-testid="v3-combine-start">
              <Icon name="tick" size={14} /><span>{T.combineStart}</span>
            </button>
            <button type="button" className="v3-button v3-quiet" onClick={close}>{T.bulkCancel}</button>
          </span>
        </form>
      )}
    </>
  );
}
