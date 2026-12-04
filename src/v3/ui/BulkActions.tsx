/**
 * Choose's selection bar: Set subject… and Apply edits to selected… for every ticked photo (bulk.ts). Each opens a
 * small form under the bar (never over the photos): a name with suggestions, or the parts of the shown photo's edits
 * to copy (Light, Colour and Detail ticked; Crop and format, local areas and spot fixes only when ticked). Each batch is
 * one Undo step, from its receipt in Jobs.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import type { V3Engine, V3Photo } from '../contract';
import { DEFAULT_EDIT_PARTS, EDIT_PARTS, type EditPart } from '../engine/editParts';
import { applyEditsToPhotos, partWord, setSubjectForPhotos, tagPhotos } from './bulk';
import { Icon } from './Icons';
import { useSay } from './shellContext';
import { loadSuggestionNames, suggestionsFor } from './subjectNames';
import { T, say } from './text';

type Open = 'subject' | 'edits' | 'tags' | null;

/** The photo menu asks for a form: `n` changes each time, `from` is the copied edit's photo (offered first). */
export interface BulkAsk { form: 'subject' | 'edits'; n: number; from: string | null }

export function BulkActions({ engine, ids, shown: onScreen, byId, ask = null }: {
  engine: V3Engine;
  /** The ticked photos. */
  ids: readonly string[];
  /** The photo shown in the panel: offered first as the one whose edits are copied. */
  shown: V3Photo | null;
  byId: ReadonlyMap<string, V3Photo>;
  /** Open a form because the photo menu asked (Paste only…, Set subject…). */
  ask?: BulkAsk | null;
}) {
  const tell = useSay();
  const [open, setOpen] = useState<Open>(null);
  const [name, setName] = useState('');
  const [names, setNames] = useState<string[]>([]);
  const [parts, setParts] = useState<EditPart[]>([...DEFAULT_EDIT_PARTS]);
  const [fromId, setFromId] = useState<string | null>(null);
  const listId = useId();
  // Photos with edits to copy: the one shown first, then the ticked ones in order.
  const sources = useMemo(() => {
    const out: V3Photo[] = [];
    const copied = ask?.form === 'edits' && ask.from ? byId.get(ask.from) : undefined;
    for (const photo of [copied, onScreen, ...ids.map((id) => byId.get(id))]) if (photo?.edit.recipe && !out.includes(photo)) out.push(photo);
    return out;
  }, [onScreen, ids, byId, ask]);
  const shown = sources.find((photo) => photo.id === fromId) ?? sources[0] ?? null;
  const targets = useMemo(() => ids.filter((id) => id !== shown?.id), [ids, shown]);
  const hasEdits = Boolean(shown?.edit.recipe);

  useEffect(() => {
    if (!ask) return;
    setOpen(ask.form);
    if (ask.form === 'edits') setFromId(ask.from);
  }, [ask?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (open === 'subject' && !names.length) void loadSuggestionNames().then(setNames, () => undefined); }, [open, names.length]);

  const [tagWords, setTagWords] = useState('');
  const [collection, setCollection] = useState('');
  const close = () => { setOpen(null); setName(''); setTagWords(''); setCollection(''); };

  const addTags = () => {
    const result = tagPhotos(engine, ids, tagWords, collection);
    tell(result.count ? 'done' : 'info', result.count ? say('bulkTagsDone', { count: result.count }) : T.bulkNothingChanged);
    close();
  };

  const setSubject = () => {
    const result = setSubjectForPhotos(engine, ids, name);
    tell(result.count ? 'done' : 'info', result.count ? say('bulkSubjectDone', { count: result.count }) : T.bulkNothingChanged);
    close();
  };

  const applyEdits = () => {
    if (!shown) return;
    const result = applyEditsToPhotos(engine, shown.id, targets, parts);
    tell(result.count ? 'done' : 'info', result.count ? say('bulkApplyDone', { count: result.count }) : T.bulkNothingChanged);
    close();
  };

  const toggle = (part: EditPart, on: boolean) => setParts((now) => EDIT_PARTS.filter((p) => (p === part ? on : now.includes(p))));
  const hits = suggestionsFor(name, names);

  return (
    <>
      <button type="button" className="v3-button" title={T.tipBulkSetSubject} aria-expanded={open === 'subject'}
        onClick={() => setOpen(open === 'subject' ? null : 'subject')} data-testid="v3-bulk-subject">
        <span>{T.bulkSetSubject}</span>
      </button>
      <button type="button" className="v3-button" title={T.tipBulkApplyEdits} aria-expanded={open === 'edits'}
        onClick={() => setOpen(open === 'edits' ? null : 'edits')} data-testid="v3-bulk-edits">
        <span>{T.bulkApplyEdits}</span>
      </button>
      <button type="button" className="v3-button" title={T.tipBulkTags} aria-expanded={open === 'tags'}
        onClick={() => setOpen(open === 'tags' ? null : 'tags')} data-testid="v3-bulk-tags">
        <span>{T.bulkTags}</span>
      </button>
      {open === 'tags' && (
        <form className="v3-bulk-form" data-testid="v3-bulk-tags-form" aria-label={say('bulkTagsHeading', { count: ids.length })}
          onSubmit={(event) => { event.preventDefault(); addTags(); }}
          onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); close(); } }}>
          <strong>{say('bulkTagsHeading', { count: ids.length })}</strong>
          <label className="v3-bulk-label">
            <span>{T.keywordsLabel}</span>
            <input className="v3-subject-input" type="text" value={tagWords} maxLength={400} autoFocus autoComplete="off"
              placeholder={T.keywordsPlaceholder} title={T.tipKeywords} data-testid="v3-bulk-tags-keywords"
              onChange={(event) => setTagWords(event.currentTarget.value)} />
          </label>
          <label className="v3-bulk-label">
            <span>{T.bulkTagsCollection}</span>
            <input className="v3-subject-input" type="text" value={collection} maxLength={200} autoComplete="off"
              placeholder={T.bulkTagsCollectionPlaceholder} data-testid="v3-bulk-tags-collection"
              onChange={(event) => setCollection(event.currentTarget.value)} />
          </label>
          <span className="v3-bulk-row">
            <button type="submit" className="v3-button" data-testid="v3-bulk-tags-apply"><Icon name="tick" size={14} /><span>{T.bulkTagsApply}</span></button>
            <button type="button" className="v3-button v3-quiet" onClick={close}>{T.bulkCancel}</button>
          </span>
        </form>
      )}
      {open === 'subject' && (
        <form className="v3-bulk-form" data-testid="v3-bulk-subject-form" aria-label={say('bulkSubjectHeading', { count: ids.length })}
          onSubmit={(event) => { event.preventDefault(); setSubject(); }}
          onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); close(); } }}>
          <label className="v3-bulk-label">
            <strong>{say('bulkSubjectHeading', { count: ids.length })}</strong>
            <input className="v3-subject-input" type="text" value={name} maxLength={120} autoFocus autoComplete="off" list={listId}
              placeholder={T.subjectPlaceholder} title={T.tipBulkSetSubject} data-testid="v3-bulk-subject-input"
              onChange={(event) => setName(event.currentTarget.value)} />
          </label>
          <datalist id={listId} aria-label={T.subjectSuggestionsLabel}>
            {hits.map((hit) => <option key={hit} value={hit} />)}
          </datalist>
          <span className="v3-bulk-row">
            <button type="submit" className="v3-button" data-testid="v3-bulk-subject-set"><Icon name="tick" size={14} /><span>{T.bulkSubjectSet}</span></button>
            <button type="button" className="v3-button v3-quiet" onClick={close}>{T.bulkCancel}</button>
          </span>
        </form>
      )}
      {open === 'edits' && (
        <form className="v3-bulk-form" data-testid="v3-bulk-edits-form" onSubmit={(event) => { event.preventDefault(); applyEdits(); }}
          onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}>
          <strong>{shown ? say('bulkApplyHeading', { name: shown.name, count: targets.length }) : T.bulkApplyNoEdits}</strong>
          {sources.length > 1 && (
            <label className="v3-field v3-bulk-label">
              <span>{T.bulkCopyFrom}</span>
              <select value={shown?.id ?? ''} onChange={(event) => setFromId(event.currentTarget.value)} data-testid="v3-bulk-edits-from">
                {sources.map((photo) => <option key={photo.id} value={photo.id}>{photo.name}</option>)}
              </select>
            </label>
          )}
          <fieldset className="v3-bulk-parts">
            <legend>{T.bulkPartsLabel}</legend>
            {EDIT_PARTS.map((part) => (
              <label key={part} className="v3-check" title={DEFAULT_EDIT_PARTS.includes(part) ? undefined : T.tipBulkPartsOff}>
                <input type="checkbox" checked={parts.includes(part)} onChange={(event) => toggle(part, event.currentTarget.checked)} data-part={part} />
                <span>{partWord(part)}</span>
              </label>
            ))}
          </fieldset>
          <p className="v3-muted">{T.tipBulkPartsOff}</p>
          <span className="v3-bulk-row">
            <button type="submit" className="v3-button" disabled={!shown || !hasEdits || !targets.length || !parts.length} data-testid="v3-bulk-edits-apply">
              <Icon name="tick" size={14} /><span>{T.bulkApply}</span>
            </button>
            <button type="button" className="v3-button v3-quiet" onClick={close}>{T.bulkCancel}</button>
          </span>
        </form>
      )}
    </>
  );
}
