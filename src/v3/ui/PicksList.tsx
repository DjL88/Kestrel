/**
 * The picks on Edit best as a filmstrip under the photo, each with its status in words. The current pick is outlined,
 * marked "current" for screen readers, and kept in view as the person moves through the picks.
 */
import { useEffect, useRef } from 'react';
import type { V3Photo } from '../contract';
import { statusWord } from './editStatus';
import { Icon } from './Icons';
import { T } from './text';
import { useReducedMotion } from './useMedia';

export function PicksList({ picks, currentId, onChoose }: { picks: readonly V3Photo[]; currentId: string | null; onChoose: (id: string) => void }) {
  const list = useRef<HTMLOListElement>(null);
  const still = useReducedMotion();
  useEffect(() => {
    const button = list.current?.querySelector<HTMLElement>('[aria-current="true"]');
    button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: still ? 'auto' : 'smooth' });
  }, [currentId, still]);
  return (
    <nav className="v3-picks" aria-labelledby="v3-picks-title">
      <h2 id="v3-picks-title" className="v3-small-heading">{T.picksList}</h2>
      <ol ref={list}>
        {picks.map((photo) => {
          const status = statusWord(photo.edit.status);
          return (
            <li key={photo.id}>
              <button type="button" className="v3-pick" aria-current={photo.id === currentId ? 'true' : undefined} onClick={() => onChoose(photo.id)}>
                <span className="v3-pick-thumb">{photo.thumbUrl && <img src={photo.thumbUrl} alt="" loading="lazy" draggable={false} />}</span>
                <span className="v3-pick-text">
                  <span className="v3-pick-name">{photo.name}</span>
                  <span className={`v3-status v3-status-${photo.edit.status}`}><Icon name={status.icon} size={14} /><span>{status.word}</span></span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
