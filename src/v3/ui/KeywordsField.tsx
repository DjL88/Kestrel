/**
 * Keywords and collections for the shown photo (Choose › This photo, under Subject). Each keyword and collection is a
 * labelled chip with a Remove button (words and an icon, never colour alone); the box adds keywords on Enter, several at
 * once with commas, a parent with ">" ("Birds > Kingfisher"). Kept in the catalogue only (src/core/keywordsCollections.ts),
 * never written into the original. Search `keyword:Birds` or `in:"Trip"` in Choose to see them.
 */
import { useId, useState, type KeyboardEvent } from 'react';
import type { V3Engine, V3Photo } from '../contract';
import { addKeywords, parseKeywords, removeCollection, removeKeywords } from '../../core/keywordsCollections';
import { Icon } from './Icons';
import { T, say } from './text';

export function KeywordsField({ engine, photo }: { engine: Pick<V3Engine, 'setTags'>; photo: V3Photo }) {
  const [draft, setDraft] = useState('');
  const id = useId();
  const keywords = photo.keywords ?? [];
  const collections = photo.collections ?? [];

  const add = () => {
    const typed = parseKeywords(draft);
    setDraft('');
    if (typed.length) engine.setTags([{ id: photo.id, keywords: addKeywords(keywords, typed) }]);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && !draft) { event.currentTarget.blur(); return; }
    // Typing here never reaches Choose's keys (P, X, arrows…).
    event.stopPropagation();
    if (event.key === 'Enter') { event.preventDefault(); add(); }
    if (event.key === 'Escape') { event.preventDefault(); setDraft(''); }
  };

  return (
    <div className="v3-subject" data-testid="v3-keywords">
      <label className="v3-subject-label" htmlFor={id}>{T.keywordsLabel}</label>
      {keywords.length > 0 && (
        <ul className="v3-bulk-row" aria-label={T.keywordsLabel} data-testid="v3-keyword-list">
          {keywords.map((word) => (
            <li key={word}>
              <button type="button" className="v3-button v3-small v3-quiet" aria-label={say('keywordRemove', { name: word })}
                title={say('keywordRemove', { name: word })}
                onClick={() => engine.setTags([{ id: photo.id, keywords: removeKeywords(keywords, [word]) }])}>
                <span>{word}</span><Icon name="minus" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input id={id} type="text" className="v3-subject-input" value={draft} maxLength={400} autoComplete="off"
        placeholder={T.keywordsPlaceholder} title={T.tipKeywords} data-testid="v3-keywords-input"
        onChange={(event) => setDraft(event.currentTarget.value)} onKeyDown={onKeyDown} onBlur={() => { if (draft.trim()) add(); }} />
      {collections.length > 0 && (
        <>
          <span className="v3-subject-label">{T.collectionsLabel}</span>
          <ul className="v3-bulk-row" aria-label={T.collectionsLabel} data-testid="v3-collection-list">
            {collections.map((name) => (
              <li key={name}>
                <button type="button" className="v3-button v3-small v3-quiet" aria-label={say('collectionRemove', { name })}
                  title={`${say('collectionRemove', { name })} ${say('tipCollectionShow', { name })}`}
                  onClick={() => engine.setTags([{ id: photo.id, collections: removeCollection(collections, name) }])}>
                  <span>{name}</span><Icon name="minus" size={12} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
