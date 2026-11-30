/**
 * One photo in the grid: the preview, then under it (never on it) its tier as an icon and a word, stars, the person's
 * decision, pick and burst size. Nothing is shown by colour alone. Memoised: a 5,000-photo grid only re-renders tiles whose photo changed.
 */
import { memo } from 'react';
import type { V3Photo } from '../contract';
import { Icon, type IconName } from './Icons';
import { T, say } from './text';

export const tileDomId = (id: string) => `v3-tile-${id.replace(/[^A-Za-z0-9_-]/g, '_')}`;

export function tierWord(photo: Pick<V3Photo, 'tier' | 'stage'>): { icon: IconName; word: string } {
  if (photo.stage === 'unreadable') return { icon: 'warning', word: T.unreadable };
  switch (photo.tier) {
    case 'best': return { icon: 'best', word: T.tierBest };
    case 'good': return { icon: 'good', word: T.tierGood };
    case 'review': return { icon: 'review', word: T.tierReview };
    default: return { icon: 'waiting', word: T.tierWaiting };
  }
}

/** Everything a screen reader hears for a tile, in one line. */
export function tileLabel(photo: V3Photo): string {
  const parts = [photo.name, tierWord(photo).word];
  if (photo.groupSize > 1) parts.push(say('burstOf', { count: photo.groupSize }));
  if (photo.decision === 'keep') parts.push(T.decisionKept);
  if (photo.decision === 'reject') parts.push(T.decisionRejected);
  if (photo.picked) parts.push(T.pickedBadge);
  parts.push(photo.rating > 0 ? say('starsOf', { count: photo.rating }) : T.noStars);
  return parts.join(', ');
}

export const Tile = memo(function Tile({ photo, top, left, width, height, selected, onSelect, onOpen }: {
  photo: V3Photo;
  top: number;
  left: number;
  width: number;
  height: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const tier = tierWord(photo);
  return (
    <div
      id={tileDomId(photo.id)}
      role="option"
      aria-selected={selected}
      aria-label={tileLabel(photo)}
      data-testid="v3-tile"
      data-tier={photo.tier ?? 'none'}
      className={`v3-tile${selected ? ' is-selected' : ''}${photo.decision === 'reject' ? ' is-rejected' : ''}`}
      style={{ transform: `translate(${left}px, ${top}px)`, width, height }}
      onClick={() => onSelect(photo.id)}
      onDoubleClick={() => onOpen(photo.id)}
    >
      <div className="v3-tile-picture" style={{ height: width }}>
        {photo.thumbUrl
          ? <img src={photo.thumbUrl} alt="" loading="lazy" decoding="async" draggable={false} />
          : <span className="v3-tile-wait">{photo.stage === 'unreadable' ? T.unreadable : T.noPreview}</span>}
      </div>
      <div className="v3-tile-caption">
        <span className="v3-tile-line">
          <span className={`v3-tier v3-tier-${photo.tier ?? 'none'}`}><Icon name={tier.icon} size={14} /><span>{tier.word}</span></span>
          <Stars rating={photo.rating} />
        </span>
        {(photo.decision || photo.picked || photo.groupSize > 1) && (
          <span className="v3-tile-line v3-tile-badges">
            {photo.decision === 'keep' && <span className="v3-badge-word"><Icon name="keep" size={13} /><span>{T.decisionKept}</span></span>}
            {photo.decision === 'reject' && <span className="v3-badge-word is-reject"><Icon name="reject" size={13} /><span>{T.decisionRejected}</span></span>}
            {photo.picked && <span className="v3-badge-word is-pick"><Icon name="pick" size={13} /><span>{T.pickedBadge}</span></span>}
            {photo.groupSize > 1 && (
              <span className="v3-badge-word v3-burst" title={say('burstOf', { count: photo.groupSize })}>
                <Icon name="burst" size={13} /><span>{photo.groupSize}</span>
              </span>
            )}
          </span>
        )}
      </div>
    </div>
  );
});

/** Stars as shapes (filled and outline), never colour alone. Read out by the tile's label. */
export function Stars({ rating }: { rating: number }) {
  if (rating <= 0) return null;
  return (
    <span className="v3-stars" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => <Icon key={n} name={n <= rating ? 'starFilled' : 'star'} size={12} />)}
    </span>
  );
}
