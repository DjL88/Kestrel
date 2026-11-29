/** The selected photo large, over the grid (Space opens and closes it, Escape closes it). */
import { useEffect, useRef } from 'react';
import type { V3Photo } from '../contract';
import { Icon } from './Icons';
import { T } from './text';
import { tierWord } from './Tile';

export function LargeView({ photo, onClose, onPrevious, onNext }: {
  photo: V3Photo;
  onClose: () => void;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { panel.current?.focus({ preventScroll: true }); }, []);
  const tier = tierWord(photo);
  return (
    <div ref={panel} className="v3-large" role="region" aria-label={photo.name} tabIndex={-1}>
      <div className="v3-large-bar">
        <button type="button" className="v3-button" onClick={onClose}><Icon name="left" /><span>{T.closeLarge}</span><kbd>Esc</kbd></button>
        <span className="v3-large-name">{photo.name}</span>
        <span className={`v3-tier v3-tier-${photo.tier ?? 'none'}`}><Icon name={tier.icon} /><span>{tier.word}</span></span>
      </div>
      <div className="v3-large-picture">
        {photo.thumbUrl ? <img src={photo.thumbUrl} alt="" draggable={false} /> : <span className="v3-muted">{T.noPreview}</span>}
        <button type="button" className="v3-large-step is-left" onClick={onPrevious} aria-label={T.previousPhoto}><Icon name="left" size={28} /></button>
        <button type="button" className="v3-large-step is-right" onClick={onNext} aria-label={T.nextPhoto}><Icon name="right" size={28} /></button>
      </div>
    </div>
  );
}
